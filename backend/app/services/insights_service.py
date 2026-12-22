"""Insights Service — AI-generated scientific summaries."""

import asyncio
import json
import re
from datetime import datetime, timezone

import httpx
from loguru import logger
from typing import Optional, List, Dict, Any
from app.data_status import DataUnavailable
from app.database import supabase
from app.config import get_settings

settings = get_settings()


class InsightsService:
    """Service for generating, persisting, and retrieving scientific insights."""

    async def _gather_context(self) -> Dict[str, str]:
        """Describe the latest real readings, keyed by the insight type they support."""

        async def latest(table: str, columns: str, date_column: str, **filters):
            query = supabase.table(table).select(columns)
            for column, value in filters.items():
                query = query.eq(column, value)
            # Forecasts reach into the future; describe only what has happened
            query = query.lte(date_column, f"{datetime.now(timezone.utc):%Y-%m-%d}T23:59:59" if date_column == "observed_at"
                              else f"{datetime.now(timezone.utc):%Y-%m-%d}")
            rows = (await asyncio.to_thread(query.order(date_column, desc=True).limit(1000).execute)).data or []
            return [r for r in rows if r[date_column] == rows[0][date_column]]

        context = {}

        rows = [r for r in await latest("cpcb_observations", "aqi, observed_at, cpcb_stations!inner(city)", "observed_at")
                if r.get("aqi") is not None]
        if rows:
            aqis = [r["aqi"] for r in rows]
            rows.sort(key=lambda r: r["aqi"], reverse=True)
            cities = list(dict.fromkeys(r["cpcb_stations"]["city"] for r in rows))
            context["aqi_trend"] = (
                f"Ground AQI (latest {rows[0]['observed_at'][:10]}, {len(rows)} stations): average {sum(aqis) / len(aqis):.1f}, "
                f"max {max(aqis)}, highest in: {', '.join(cities[:4])}."
            )

        rows = [r for r in await latest("tropomi_products", "column_value, observed_date", "observed_date", product_type="HCHO")
                if r.get("column_value") is not None]
        if rows:
            values = [r["column_value"] for r in rows]
            context["hotspot"] = (
                f"TROPOMI HCHO (latest {rows[0]['observed_date']}, {len(values)} readings): "
                f"average {sum(values) / len(values):.2e} mol/m², max {max(values):.2e} mol/m²."
            )

        rows = await latest("fire_records", "frp, state, detected_date", "detected_date")
        if rows:
            frps = [r["frp"] for r in rows if r.get("frp") is not None]
            states = sorted({r["state"] for r in rows if r.get("state") and r["state"] != "Unknown"})
            text = f"Active fires (latest {rows[0]['detected_date']}): {len(rows)} detections"
            if frps:
                text += f", average FRP {sum(frps) / len(frps):.1f} MW"
            if states:
                text += f", states: {', '.join(states[:3])}"
            context["fire_impact"] = text + "."

        rows = [r for r in await latest("meteorological_data", "wind_speed_10m, observed_date", "observed_date")
                if r.get("wind_speed_10m") is not None]
        if rows:
            winds = [r["wind_speed_10m"] for r in rows]
            context["transport"] = f"Winds (latest {rows[0]['observed_date']}): average {sum(winds) / len(winds):.1f} m/s."

        return context

    @staticmethod
    def _build_prompt(context: Dict[str, str], types: List[str]) -> str:
        data_block = "\n".join(context[t] for t in types)
        return (
            f"Based only on the environmental data below, write exactly {len(types)} scientific environmental "
            f"insight(s), one for each of these types: {', '.join(types)}.\n\n"
            f"Environmental Data:\n{data_block}\n\n"
            f"Use only numbers, dates and places given in the data. Never invent or estimate values.\n"
            f"Return a raw JSON list with no markdown formatting. Each object must contain these exact keys:\n"
            f"- 'insight_type': one of {types}\n"
            f"- 'title': A short title (4-6 words)\n"
            f"- 'summary': A 1-2 sentence technical explanation referencing numbers and dates from the data.\n"
            f"- 'detailed_text': A 1-2 sentence mitigation or policy action recommendation.\n"
            f"- 'severity': one of ['info', 'warning', 'critical']\n"
            f"- 'region': The affected region, or 'India' if the data does not name one\n"
        )

    @staticmethod
    def _parse_json(text: str) -> List[Dict]:
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip())
        return json.loads(text)

    async def _ask_nvidia(self, prompt: str) -> List[Dict]:
        async with httpx.AsyncClient() as client:
            resp = await client.post(
                "https://integrate.api.nvidia.com/v1/chat/completions",
                headers={"Authorization": f"Bearer {settings.NVIDIA_API_KEY}", "Accept": "application/json"},
                json={
                    "model": "meta/llama-3.1-70b-instruct",
                    "messages": [
                        {"role": "system", "content": "You are a professional environmental data analyst. Return ONLY raw JSON, without backticks or markdown code block formatting."},
                        {"role": "user", "content": prompt},
                    ],
                    "temperature": 0.1,
                    "max_tokens": 1000,
                },
                timeout=12.0,
            )
        resp.raise_for_status()
        return self._parse_json(resp.json()["choices"][0]["message"]["content"])

    async def _ask_gemini(self, prompt: str) -> List[Dict]:
        from google import genai

        client = genai.Client(api_key=settings.GEMINI_API_KEY)
        response = await asyncio.to_thread(
            client.models.generate_content, model="gemini-2.5-flash", contents=prompt
        )
        return self._parse_json(response.text)

    async def generate_live_insights(self) -> List[Dict]:
        """Have AI describe the latest real readings. Topics without real data are skipped."""
        context = await self._gather_context()
        if not context:
            logger.info("No real data available, so no insights were generated.")
            return []

        def configured(key: str) -> bool:
            return bool(key) and "placeholder" not in key.lower()

        providers = []
        if configured(settings.NVIDIA_API_KEY):
            providers.append(self._ask_nvidia)
        if configured(settings.GEMINI_API_KEY):
            providers.append(self._ask_gemini)

        types = list(context)
        insights_list: List[Dict] = []

        # With both providers, each writes half of the insights
        if len(providers) == 2 and len(types) > 1:
            half = (len(types) + 1) // 2
            try:
                for ask, part in zip(providers, (types[:half], types[half:])):
                    insights_list += await ask(self._build_prompt(context, part))
            except Exception as e:
                logger.error(f"Dual AI insights generation failed: {e}. Trying one provider at a time.")
                insights_list = []

        for ask in providers:
            if insights_list:
                break
            try:
                insights_list = await ask(self._build_prompt(context, types))
            except Exception as e:
                logger.error(f"Insights generation failed: {e}")

        # Replace stored insights only once new ones exist
        if insights_list:
            for item in insights_list:
                item.pop("id", None)
            try:
                await asyncio.to_thread(supabase.table("ai_insights").delete().neq("id", 0).execute)
                await asyncio.to_thread(supabase.table("ai_insights").insert(insights_list).execute)
            except DataUnavailable:
                raise
            except Exception as e:
                logger.error(f"Error storing insights: {e}")

        return insights_list

    async def get_insights(
        self, insight_type: Optional[str] = None, region: Optional[str] = None,
        severity: Optional[str] = None, limit: int = 20
    ) -> List[Dict]:
        """List scientific insights from database, generating them if empty."""
        query = supabase.table("ai_insights").select("*")
        if insight_type:
            query = query.eq("insight_type", insight_type)
        if region:
            query = query.eq("region", region)
        if severity:
            query = query.eq("severity", severity)
            
        result = await asyncio.to_thread(query.order("created_at", desc=True).limit(limit).execute)
        data = result.data or []
        
        # Seeding database if empty
        if not data:
            data = await self.generate_live_insights()
            # Re-apply filters if seeding occurred
            if insight_type or region or severity:
                data = [
                    i for i in data 
                    if (not insight_type or i.get("insight_type") == insight_type) and
                       (not region or i.get("region") == region) and
                       (not severity or i.get("severity") == severity)
                ]
        
        # Map backend fields to backward-compatible keys
        mapped_data = []
        for i in data:
            item = dict(i)
            item["insight_text"] = item.get("summary", "")
            item["recommended_action"] = item.get("detailed_text", "")
            mapped_data.append(item)
            
        return mapped_data

    async def get_executive_summary(self) -> Dict[str, Any]:
        """Generate executive summary from all insights."""
        query = supabase.table("ai_insights").select("*").order("created_at", desc=True).limit(50)
        all_insights = await asyncio.to_thread(query.execute)
        insights = all_insights.data or []
        
        if not insights:
            insights = await self.get_insights()
            
        by_type = {}
        for i in insights:
            t = i.get("insight_type", "general")
            if t not in by_type:
                by_type[t] = []
            by_type[t].append(i)
            
        summary_text = "Data unavailable: there are no insights based on real data yet."
        if insights:
            summaries = [f"- {i.get('title')}: {i.get('summary')}" for i in insights[:4]]
            context_str = "\n".join(summaries)
            
            if settings.GEMINI_API_KEY:
                try:
                    from google import genai
                    client = genai.Client(api_key=settings.GEMINI_API_KEY)
                    prompt = (
                        f"Summarize these environmental alerts into a brief, highly professional, "
                        f"and executive-level summary paragraph (2-3 sentences max) for policy makers:\n\n"
                        f"{context_str}"
                    )
                    response = await asyncio.to_thread(
                        client.models.generate_content,
                        model='gemini-2.5-flash',
                        contents=prompt,
                    )
                    summary_text = response.text.strip()
                except Exception as e:
                    logger.error(f"Executive summary generation failed: {e}")
                    summary_text = " ".join(i.get("summary", "") for i in insights[:4])
            else:
                summary_text = " ".join(i.get("summary", "") for i in insights[:4])

        mapped_insights = []
        for i in insights[:10]:
            item = dict(i)
            item["insight_text"] = item.get("summary", "")
            item["recommended_action"] = item.get("detailed_text", "")
            mapped_insights.append(item)
            
        return {
            "summary": summary_text,
            "total_insights": len(insights),
            "by_category": {k: len(v) for k, v in by_type.items()},
            "critical_alerts": [i for i in mapped_insights if i.get("severity") == "critical"],
            "latest_insights": mapped_insights,
        }

    async def get_aqi_insights(self) -> List[Dict]:
        return await self.get_insights(insight_type="aqi_trend")

    async def get_hcho_insights(self) -> List[Dict]:
        return await self.get_insights(insight_type="hotspot")

    async def get_fire_insights(self) -> List[Dict]:
        return await self.get_insights(insight_type="fire_impact")

    async def get_transport_insights(self) -> List[Dict]:
        return await self.get_insights(insight_type="transport")
