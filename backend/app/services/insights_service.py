"""Insights Service — AI-generated scientific summaries."""

import asyncio
import json

from loguru import logger
from typing import Optional, List, Dict, Any
from app.data_status import DataUnavailable
from app.database import supabase
from app.services.ai_client import AIUnavailable, ask_ai, strip_code_fence, unsupported_numbers
from app.services.report_writer import gather_facts


class InsightsService:
    """Service for generating, persisting, and retrieving scientific insights."""

    async def _gather_context(self) -> Dict[str, str]:
        """The latest real readings inside India, keyed by the insight type they support."""
        facts, _ = await gather_facts()
        types = {"air quality": "aqi_trend", "formaldehyde": "hotspot", "fires": "fire_impact", "weather": "transport"}
        return {types[topic]: " ".join(lines) for topic, lines in facts.items()}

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

    async def generate_live_insights(self) -> List[Dict]:
        """Have AI describe the latest real readings. Topics without real data are skipped."""
        context = await self._gather_context()
        if not context:
            logger.info("No real data available, so no insights were generated.")
            return []

        types = list(context)
        insights_list: List[Dict] = []
        try:
            text, _ = await ask_ai(self._build_prompt(context, types))
            facts = " ".join(context.values())
            insights_list = [i for i in json.loads(strip_code_fence(text), strict=False)
                             if i.get("insight_type") in types and not unsupported_numbers(str(i.get("summary", "")), facts)]
        except (AIUnavailable, ValueError, AttributeError) as e:
            logger.error(f"Insights generation failed: {type(e).__name__}")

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
            
            summary_text = " ".join(i.get("summary", "") for i in insights[:4])
            try:
                text, _ = await ask_ai(
                    "Summarize these environmental alerts into one short, clear paragraph (2-3 sentences) for policy makers. "
                    f"Use only the numbers, dates and places given:\n\n{context_str}"
                )
                if not unsupported_numbers(text, context_str):
                    summary_text = text
            except AIUnavailable:
                pass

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
