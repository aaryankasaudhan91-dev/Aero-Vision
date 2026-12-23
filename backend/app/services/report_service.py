"""Report Service — Research paper and report generation."""

import asyncio
import io
import re
import html
from typing import Optional, List, Dict, Any
from datetime import datetime

from fastapi import HTTPException
from reportlab.lib.pagesizes import letter
from reportlab.lib import colors
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, PageBreak, KeepTogether, Table, TableStyle
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.enums import TA_JUSTIFY, TA_CENTER, TA_LEFT
from reportlab.pdfgen import canvas

from app.data_status import DataUnavailable, mark_unavailable
from app.database import supabase
from app.schemas import ReportRequest
from app.services.ai_client import AIUnavailable
from app.services.report_writer import write_report


WRITING_SECONDS = 55  # the website stops waiting after 65


class NumberedCanvas(canvas.Canvas):
    """Canvas class to generate custom footers with page numbers ('Page X of Y') and headers."""
    
    def __init__(self, *args, **kwargs):
        super(NumberedCanvas, self).__init__(*args, **kwargs)
        self._saved_page_states = []

    def showPage(self):
        self._saved_page_states.append(dict(self.__dict__))
        self._startPage()

    def save(self):
        num_pages = len(self._saved_page_states)
        for state in self._saved_page_states:
            self.__dict__.update(state)
            self.draw_page_decorations(num_pages)
            super(NumberedCanvas, self).showPage()
        super(NumberedCanvas, self).save()

    def draw_page_decorations(self, page_count):
        self.saveState()
        
        # Draw decorations only on pages after page 1 (cover header is fine on page 1)
        if self._pageNumber > 1:
            # Header text
            self.setFont("Helvetica-Bold", 8)
            self.setFillColor(colors.HexColor("#1860A8"))  # Logo blue
            self.drawString(54, 750, "AEROVISION")
            
            self.setFont("Helvetica", 8)
            self.setFillColor(colors.HexColor("#6B7280"))  # Gray-500
            self.drawRightString(612 - 54, 750, "AIR QUALITY REPORT")
            
            # Header Line
            self.setStrokeColor(colors.HexColor("#E5E7EB"))  # Gray-200
            self.setLineWidth(0.75)
            self.line(54, 742, 612 - 54, 742)
            
            # Footer Line
            self.line(54, 48, 612 - 54, 48)
            
            # Footer
            self.setFont("Helvetica", 8)
            self.setFillColor(colors.HexColor("#6B7280"))
            self.drawString(54, 36, "Student project. Not an official ISRO or CPCB publication.")
            
            page_text = f"Page {self._pageNumber} of {page_count}"
            self.drawRightString(612 - 54, 36, page_text)
            
        self.restoreState()


SUPERSCRIPTS = str.maketrans("⁰¹²³⁴⁵⁶⁷⁸⁹⁻", "0123456789-")


def md_to_reportlab_html(text: str) -> str:
    """Converts basic markdown tags to ReportLab supported HTML-like tags."""
    if not text:
        return ""
    # The PDF fonts have no superscript characters and few symbols
    text = re.sub("[⁰¹²³⁴⁵⁶⁷⁸⁹⁻]+", lambda m: "\x01" + m.group().translate(SUPERSCRIPTS) + "\x02", text)
    for symbol, plain in (("≥", ">="), ("≤", "<="), ("−", "-"), ("→", "to"), ("₂", "2"), ("₃", "3")):
        text = text.replace(symbol, plain)
    text = text.encode("cp1252", "replace").decode("cp1252")
    # Escape HTML entities first to avoid parsing errors
    text = html.escape(text)
    
    # Restore basic characters escaped by html.escape that are safe for rendering
    text = text.replace("&amp;lt;", "&lt;").replace("&amp;gt;", "&gt;")
    text = text.replace("&amp;amp;", "&amp;")
    
    text = text.replace("\x01", "<super>").replace("\x02", "</super>")
    # Bold: **text** -> <b>text</b>
    text = re.sub(r'\*\*(.*?)\*\*', r'<b>\1</b>', text)
    # Italic: *text* -> <i>text</i>
    text = re.sub(r'\*(.*?)\*', r'<i>\1</i>', text)
    # Monospace: `text` -> <font face="Courier">\1</font>
    text = re.sub(r'`(.*?)`', r'<font face="Courier" size="8.5" color="#4B5563">\1</font>', text)
    
    return text


def draw_watermark(page, _doc) -> None:
    """Runs before the page's text is drawn, so the watermark stays behind the words."""
    page.saveState()
    page.setFont("Helvetica-Bold", 55)
    page.setFillColor(colors.HexColor("#F1F5F9"))
    page.translate(306, 396)
    page.rotate(45)
    page.drawCentredString(0, 0, "AERO VISION")
    page.restoreState()


def parse_markdown_to_flowables(text: str, styles) -> list:
    """Parses a markdown section into a list of ReportLab Flowables."""
    flowables = []
    lines = text.split("\n")
    in_list = False
    list_items = []
    
    for line in lines:
        line = line.strip()
        if not line:
            if in_list:
                for item in list_items:
                    flowables.append(Paragraph(f"• {item}", styles["BodyList"]))
                    flowables.append(Spacer(1, 3))
                list_items = []
                in_list = False
            continue
            
        # Match headers
        if line.startswith("###"):
            header_text = line.replace("###", "").strip()
            flowables.append(Spacer(1, 8))
            flowables.append(Paragraph(md_to_reportlab_html(header_text), styles["ReportHeading3"]))
            flowables.append(Spacer(1, 4))
        elif line.startswith("##"):
            header_text = line.replace("##", "").strip()
            flowables.append(Spacer(1, 12))
            flowables.append(Paragraph(md_to_reportlab_html(header_text), styles["ReportHeading2"]))
            flowables.append(Spacer(1, 6))
        elif line.startswith("#"):
            header_text = line.replace("#", "").strip()
            flowables.append(Spacer(1, 16))
            flowables.append(Paragraph(md_to_reportlab_html(header_text), styles["ReportHeading1"]))
            flowables.append(Spacer(1, 8))
        # Match list items
        elif line.startswith("- ") or line.startswith("* "):
            in_list = True
            item_text = line[2:].strip()
            list_items.append(md_to_reportlab_html(item_text))
        elif re.match(r'^\d+\.\s', line):
            in_list = True
            item_text = re.sub(r'^\d+\.\s', '', line).strip()
            list_items.append(md_to_reportlab_html(item_text))
        else:
            if in_list:
                for item in list_items:
                    flowables.append(Paragraph(f"• {item}", styles["BodyList"]))
                    flowables.append(Spacer(1, 3))
                list_items = []
                in_list = False
            
            # Normal paragraph text
            flowables.append(Paragraph(md_to_reportlab_html(line), styles["ReportBody"]))
            flowables.append(Spacer(1, 8))
            
    if in_list:
        for item in list_items:
            flowables.append(Paragraph(f"• {item}", styles["BodyList"]))
            flowables.append(Spacer(1, 3))
            
    return flowables


class ReportService:
    """Service for generating research reports and PDF documents."""

    def __init__(self):
        self._writing = asyncio.Lock()

    async def list_reports(
        self,
        report_type: Optional[str] = None,
        search: Optional[str] = None,
        start_date: Optional[str] = None,
        end_date: Optional[str] = None,
        limit: int = 20
    ) -> List[Dict]:
        """Lists generated reports with optional query filters."""
        query = supabase.table("reports").select("*")
        if report_type:
            query = query.eq("report_type", report_type)
        if search:
            query = query.ilike("title", f"%{search}%")
        if start_date:
            query = query.gte("generated_at", start_date)
        if end_date:
            query = query.lte("generated_at", f"{end_date}T23:59:59")
            
        result = await asyncio.to_thread(query.order("generated_at", desc=True).limit(limit).execute)
        return result.data or []

    async def generate_report(self, request: ReportRequest) -> Dict:
        """Write a report from the latest real data and save it."""
        if self._writing.locked():
            raise HTTPException(429, "Another report is being written. Please try again in a minute.")
        async with self._writing:
            try:
                content = await asyncio.wait_for(
                    write_report(request.title, request.report_type, list(request.include_sections)), WRITING_SECONDS)
            except (AIUnavailable, asyncio.TimeoutError):
                raise HTTPException(502, "The AI writer is not available right now, so no report was saved. Please try again later.")
            if not content:
                mark_unavailable()
                raise DataUnavailable("No real data to report on")

            report_data = {
                "report_type": request.report_type,
                "title": request.title,
                "abstract": content.get("abstract", ""),
                "content": content,
                "status": "generated",
            }
            result = await asyncio.to_thread(supabase.table("reports").insert(report_data).execute)
            return result.data[0] if result.data else report_data

    async def get_report(self, report_id: int) -> Dict:
        """Retrieves a single report from database by ID with multi-level resilient fallback."""
        try:
            result = await asyncio.to_thread(supabase.table("reports").select("*").eq("id", report_id).single().execute)
            if result and result.data:
                if isinstance(result.data, list):
                    return result.data[0] if len(result.data) > 0 else {}
                return result.data
        except Exception:
            pass

        try:
            result = await asyncio.to_thread(supabase.table("reports").select("*").eq("id", report_id).limit(1).execute)
            if result and result.data and isinstance(result.data, list) and len(result.data) > 0:
                return result.data[0]
        except Exception:
            pass
        return {}

    async def download_report(self, report_id: int) -> Dict:
        """Returns standard download status and schema configuration (kept for backward compatibility)."""
        report = await self.get_report(report_id)
        return {"report_id": report_id, "pdf_path": report.get("pdf_path"), "status": report.get("status")}

    async def download_report_pdf(self, report_id: int) -> Optional[io.BytesIO]:
        """Compiles the database report sections into a beautifully typeset binary PDF file using ReportLab."""
        report = await self.get_report(report_id)
        if not report:
            return None
            
        buffer = io.BytesIO()
        # Setup page template: 0.75 margin is 54 points. letter is 612x792.
        doc = SimpleDocTemplate(
            buffer,
            pagesize=letter,
            leftMargin=54,
            rightMargin=54,
            topMargin=72,
            bottomMargin=72
        )
        
        styles = getSampleStyleSheet()
        
        # Typography configurations
        h1_style = ParagraphStyle(
            'ReportHeading1',
            parent=styles['Heading1'],
            fontName='Helvetica-Bold',
            fontSize=14,
            leading=18,
            textColor=colors.HexColor("#12305F"),
            spaceBefore=14,
            spaceAfter=8,
            keepWithNext=True
        )
        h2_style = ParagraphStyle(
            'ReportHeading2',
            parent=styles['Heading2'],
            fontName='Helvetica-Bold',
            fontSize=11,
            leading=15,
            textColor=colors.HexColor("#1860A8"),  # Logo blue
            spaceBefore=12,
            spaceAfter=6,
            keepWithNext=True
        )
        h3_style = ParagraphStyle(
            'ReportHeading3',
            parent=styles['Heading3'],
            fontName='Helvetica-Bold',
            fontSize=9.5,
            leading=13,
            textColor=colors.HexColor("#4B5563"),
            spaceBefore=10,
            spaceAfter=4,
            keepWithNext=True
        )
        body_style = ParagraphStyle(
            'ReportBody',
            parent=styles['BodyText'],
            fontName='Times-Roman',
            fontSize=10,
            leading=14.5,
            textColor=colors.HexColor("#1F2937"),
            alignment=TA_JUSTIFY,
            spaceAfter=6
        )
        list_style = ParagraphStyle(
            'BodyList',
            parent=styles['BodyText'],
            fontName='Times-Roman',
            fontSize=9.5,
            leading=13.5,
            textColor=colors.HexColor("#1F2937"),
            leftIndent=15,
            spaceAfter=3
        )
        abstract_style = ParagraphStyle(
            'ReportAbstract',
            parent=styles['BodyText'],
            fontName='Times-Italic',
            fontSize=9,
            leading=13.5,
            textColor=colors.HexColor("#374151"),
            alignment=TA_JUSTIFY
        )
        
        styles.add(h1_style)
        styles.add(h2_style)
        styles.add(h3_style)
        styles.add(body_style)
        styles.add(list_style)
        styles.add(abstract_style)
        
        story = []
        
        # 1. Document Title Cover Header
        type_str = report.get("report_type", "research_paper").replace("_", " ").upper()
        title_str = report.get("title", "AeroVision Environmental Report")
        date_val = report.get("generated_at") or report.get("created_at") or datetime.now().isoformat()
        
        try:
            dt = datetime.fromisoformat(date_val.replace("Z", "+00:00"))
            formatted_date = dt.strftime("%B %d, %Y")
        except Exception:
            formatted_date = str(date_val)[:10]
            
        type_p = Paragraph(f"<font color='#1860A8'><b>{type_str}</b></font>", ParagraphStyle('TypeP', fontName='Helvetica-Bold', fontSize=10, spaceAfter=8))
        story.append(type_p)
        
        title_p = Paragraph(md_to_reportlab_html(title_str), ParagraphStyle('TitleP', fontName='Helvetica-Bold', fontSize=20, leading=24, textColor=colors.HexColor("#111827"), spaceAfter=10))
        story.append(title_p)
        
        meta_html = (
            f"<b>Created by:</b> AeroVision (automatic report, text written with AI)<br/>"
            f"<b>Date:</b> {formatted_date}<br/>"
            f"<b>Data:</b> CPCB, Copernicus Sentinel-5P, NASA FIRMS, Open-Meteo, NOAA"
        )
        meta_p = Paragraph(meta_html, ParagraphStyle('MetaP', fontName='Helvetica', fontSize=8.5, leading=13, textColor=colors.HexColor("#6B7280"), spaceAfter=15))
        story.append(meta_p)
        
        # Line separator
        line_table = Table([[""]], colWidths=[612 - 108])
        line_table.setStyle(TableStyle([
            ('LINEBELOW', (0,0), (-1,-1), 1.5, colors.HexColor("#1860A8")),
            ('BOTTOMPADDING', (0,0), (-1,-1), 0),
            ('TOPPADDING', (0,0), (-1,-1), 0),
        ]))
        story.append(line_table)
        story.append(Spacer(1, 15))
        
        # 2. Abstract Callout Box
        abstract_text = report.get("abstract", "")
        if abstract_text:
            abs_p = Paragraph(f"<b>ABSTRACT:</b> {md_to_reportlab_html(abstract_text)}", abstract_style)
            abs_table = Table([[abs_p]], colWidths=[612 - 108])
            abs_table.setStyle(TableStyle([
                ('BACKGROUND', (0,0), (-1,-1), colors.HexColor("#F9FAFB")),  # slate-50
                ('LINELEFT', (0,0), (0,-1), 3, colors.HexColor("#1860A8")),
                ('TOPPADDING', (0,0), (-1,-1), 10),
                ('BOTTOMPADDING', (0,0), (-1,-1), 10),
                ('LEFTPADDING', (0,0), (-1,-1), 12),
                ('RIGHTPADDING', (0,0), (-1,-1), 12),
            ]))
            story.append(abs_table)
            story.append(Spacer(1, 15))
            
        # 3. Document Sections Flowables
        import json
        raw_content = report.get("content")
        if isinstance(raw_content, str):
            try:
                report_content = json.loads(raw_content)
            except Exception:
                report_content = {}
        elif isinstance(raw_content, dict):
            report_content = raw_content
        else:
            report_content = {}

        sections_order = ["introduction", "methodology", "datasets", "results", "discussion", "conclusion", "references"]
        
        has_sections = any(bool(report_content.get(sec)) for sec in sections_order)
        if not has_sections:
            report_content = {"results": "Data unavailable: this report has no stored content."}

        number = 0
        for sec in sections_order:
            sec_text = report_content.get(sec)
            if not sec_text:
                continue
                
            sec_name = sec.replace("_", " ").upper()
            number += 1
            sec_title = f"{number}. {sec_name}"
            
            heading_p = Paragraph(sec_title, h1_style)
            story.append(KeepTogether([heading_p, Spacer(1, 4)]))
            
            sec_flowables = parse_markdown_to_flowables(sec_text, styles)
            for f in sec_flowables:
                story.append(f)
                
            story.append(Spacer(1, 12))
            
        doc.build(story, onFirstPage=draw_watermark, onLaterPages=draw_watermark, canvasmaker=NumberedCanvas)
        buffer.seek(0)
        return buffer
