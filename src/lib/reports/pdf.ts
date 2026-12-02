import PDFDocument from "pdfkit";
import type { ReportSnapshot } from "./data";

const BRAND = "#1c6ff5";
const INK = "#0f172a";
const MUTED = "#64748b";
const LINE = "#e2e8f0";
const DANGER = "#dc2626";
const WARN = "#d97706";
const GOOD = "#059669";

function clean(value: string | null | undefined): string {
  if (!value) return "";
  return value
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/[^\x00-\xFF]/g, "?");
}

function truncate(value: string, max: number): string {
  const text = clean(value);
  return text.length > max ? `${text.slice(0, max - 1)}...` : text;
}

function severityColor(severity: string): string {
  switch (severity) {
    case "CRITICAL":
      return DANGER;
    case "HIGH":
      return "#ea580c";
    case "MEDIUM":
      return WARN;
    default:
      return "#0284c7";
  }
}

export async function renderReportPdf(snapshot: ReportSnapshot): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margins: { top: 48, bottom: 48, left: 48, right: 48 },
      bufferPages: true,
      info: {
        Title: snapshot.title,
        Author: "Nexelt Website Manager Agent",
        Subject: "Website maintenance report",
        CreationDate: new Date(),
      },
    });

    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const pageWidth = doc.page.width;
    const contentWidth = pageWidth - 96;
    const footerY = doc.page.height - 32;

    const ensure = (height: number) => {
      if (doc.y + height > doc.page.height - 72) {
        doc.addPage();
        return true;
      }
      return false;
    };

    const sectionTitle = (title: string) => {
      ensure(40);
      doc.moveDown(0.8);
      doc.font("Helvetica-Bold").fontSize(12).fillColor(INK).text(clean(title), 48, doc.y);
      doc.moveDown(0.25);
      doc.strokeColor(BRAND).lineWidth(1.5).moveTo(48, doc.y).lineTo(48 + 36, doc.y).stroke();
      doc.moveDown(0.7);
    };

    const paragraph = (text: string) => {
      doc.font("Helvetica").fontSize(9).fillColor("#334155").text(clean(text), 48, doc.y, {
        width: contentWidth,
        align: "left",
        lineGap: 2,
      });
      doc.moveDown(0.35);
    };

    // Cover header
    doc.save();
    doc.rect(0, 0, pageWidth, 118).fill(BRAND);
    doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(10).text("NEXELT-WEBSITE-MANAGER-AGENT", 48, 38);
    doc.font("Helvetica-Bold").fontSize(20).text(clean(snapshot.title), 48, 56, { width: contentWidth });
    doc.font("Helvetica").fontSize(9).fillColor("#dbeafe").text(clean(snapshot.subtitle), 48, 88, {
      width: contentWidth,
    });
    doc.restore();
    doc.y = 136;

    doc.font("Helvetica").fontSize(9).fillColor(MUTED);
    doc.text(
      `Generated ${new Date(snapshot.generatedAt).toLocaleString("en-US")}   |   Period ${
        snapshot.periodStart ? new Date(snapshot.periodStart).toLocaleDateString("en-US") : "-"
      } to ${snapshot.periodEnd ? new Date(snapshot.periodEnd).toLocaleDateString("en-US") : "-"}   |   Read-only monitoring report`,
      48,
      doc.y,
      { width: contentWidth }
    );

    // Summary grid
    sectionTitle("Executive summary");
    const summaryItems = [
      ["Websites", String(snapshot.summary.websites)],
      ["Healthy", String(snapshot.summary.healthy)],
      ["Warnings", String(snapshot.summary.warning)],
      ["Critical", String(snapshot.summary.critical)],
      ["Down", String(snapshot.summary.down)],
      ["Open issues", String(snapshot.summary.openIssues)],
      ["Critical issues", String(snapshot.summary.criticalIssues)],
      ["Fixed in period", String(snapshot.summary.fixedInPeriod)],
      ["Avg. health", snapshot.summary.averageHealth !== null ? `${snapshot.summary.averageHealth}/100` : "n/a"],
    ];
    const boxW = (contentWidth - 24) / 3;
    const boxH = 52;
    let startY = doc.y;
    summaryItems.forEach((item, index) => {
      const col = index % 3;
      const row = Math.floor(index / 3);
      const x = 48 + col * (boxW + 12);
      const y = startY + row * (boxH + 8);
      if (row > 0 && y + boxH > doc.page.height - 80) {
        doc.addPage();
        startY = 48;
        return;
      }
      doc.roundedRect(x, y, boxW, boxH, 4).fillAndStroke("#f8fafc", LINE);
      doc.fillColor(MUTED).font("Helvetica").fontSize(8).text(item[0], x + 10, y + 10, { width: boxW - 20 });
      doc.fillColor(INK).font("Helvetica-Bold").fontSize(15).text(item[1], x + 10, y + 27, { width: boxW - 20 });
    });
    doc.y = startY + 3 * (boxH + 8) + 4;

    paragraph(
      `${snapshot.summary.websites} website(s) in scope. ${snapshot.summary.openIssues} open issue(s), including ${snapshot.summary.criticalIssues} critical and ${snapshot.summary.highIssues} high severity. ${snapshot.summary.fixedInPeriod} issue(s) were marked fixed during the reporting period. Average Lighthouse performance: ${snapshot.summary.averagePerformance ?? "not available"}.`
    );

    // Table helper
    const table = (headers: string[], widths: number[], rows: string[][], options?: { colorColumn?: number }) => {
      const rowHeight = 18;
      const drawHeader = () => {
        doc.rect(48, doc.y, contentWidth, rowHeight).fill("#eff6ff");
        let x = 48;
        doc.font("Helvetica-Bold").fontSize(7.5).fillColor(INK);
        headers.forEach((header, index) => {
          doc.text(clean(header), x + 4, doc.y + 5, { width: widths[index] - 8, ellipsis: true, lineBreak: false });
          x += widths[index];
        });
        doc.y += rowHeight;
      };
      ensure(rowHeight * 2);
      drawHeader();
      rows.forEach((row, rowIndex) => {
        if (ensure(rowHeight + 2)) drawHeader();
        if (rowIndex % 2 === 0) doc.rect(48, doc.y, contentWidth, rowHeight).fill("#fbfdff");
        let x = 48;
        row.forEach((cell, columnIndex) => {
          const color =
            options?.colorColumn === columnIndex
              ? severityColor(cell)
              : columnIndex === 0
                ? INK
                : "#334155";
          doc.font(columnIndex === 0 ? "Helvetica-Bold" : "Helvetica").fontSize(7.5).fillColor(color);
          doc.text(truncate(cell, Math.floor(widths[columnIndex] / 4.2)), x + 4, doc.y + 5, {
            width: widths[columnIndex] - 8,
            ellipsis: true,
            lineBreak: false,
          });
          x += widths[columnIndex];
        });
        doc.y += rowHeight;
      });
      doc.strokeColor(LINE).lineWidth(0.5).moveTo(48, doc.y).lineTo(48 + contentWidth, doc.y).stroke();
      doc.moveDown(0.5);
    };

    const attention = snapshot.websites
      .filter((w) => w.status !== "HEALTHY" || w.openIssues > 0)
      .sort((a, b) => (a.healthScore ?? 101) - (b.healthScore ?? 101))
      .slice(0, 60);

    sectionTitle("Websites requiring attention");
    if (attention.length === 0) {
      paragraph("No websites currently require attention. All scanned websites are healthy.");
    } else {
      table(
        ["Website", "Client", "Tech", "Status", "Health", "Issues", "Last scan"],
        [118, 92, 62, 56, 42, 40, 89],
        attention.map((w) => [
          w.name,
          w.clientName,
          w.technology,
          w.status,
          w.healthScore !== null ? String(w.healthScore) : "-",
          String(w.openIssues),
          w.lastScanAt ? new Date(w.lastScanAt).toLocaleDateString("en-US") : "never",
        ]),
        { colorColumn: 3 }
      );
      if (snapshot.websites.length > attention.length) {
        paragraph(`+ ${snapshot.websites.length - attention.length} more website(s) are included in the CSV export.`);
      }
    }

    const prioritized = [...snapshot.issues]
      .filter((i) => i.status === "OPEN" || i.status === "IN_PROGRESS")
      .sort(
        (a, b) =>
          ["CRITICAL", "HIGH", "MEDIUM", "LOW"].indexOf(a.severity) -
          ["CRITICAL", "HIGH", "MEDIUM", "LOW"].indexOf(b.severity)
      )
      .slice(0, 40);

    sectionTitle("Open issues");
    if (prioritized.length === 0) {
      paragraph("There are no open issues in this report scope.");
    } else {
      table(
        ["Severity", "Website", "Issue", "Category", "Status"],
        [58, 105, 232, 64, 40],
        prioritized.map((i) => [i.severity, i.website, i.title, i.category, i.status]),
        { colorColumn: 0 }
      );
      paragraph("Detailed evidence, timestamps and AI recommendations for these issues are included below and in the CSV export.");
    }

    const detailed = prioritized.filter((i) => i.severity === "CRITICAL" || i.severity === "HIGH").slice(0, 12);
    if (detailed.length > 0) {
      sectionTitle("Critical and high-severity issue details");
      for (const issue of detailed) {
        ensure(90);
        doc.font("Helvetica-Bold").fontSize(9.5).fillColor(severityColor(issue.severity));
        doc.text(`${issue.severity}  `, 48, doc.y, { continued: true, width: contentWidth });
        doc.fillColor(INK).text(clean(issue.title));
        doc.font("Helvetica").fontSize(8).fillColor(MUTED);
        doc.text(`${clean(issue.website)}  |  ${clean(issue.category)}  |  ${clean(issue.affectedUrl ?? issue.websiteUrl)}`);
        if (issue.aiRecommendation) {
          doc.font("Helvetica").fontSize(8).fillColor("#334155").text(`AI recommendation: ${clean(issue.aiRecommendation)}`, 58, doc.y, {
            width: contentWidth - 10,
            lineGap: 1.5,
          });
        }
        doc.moveDown(0.5);
      }
    }

    const performance = snapshot.websites
      .filter((w) => w.performanceScore !== null)
      .sort((a, b) => (a.performanceScore ?? 101) - (b.performanceScore ?? 101))
      .slice(0, 25);
    if (performance.length > 0) {
      sectionTitle("Performance overview");
      table(
        ["Website", "Client", "Performance", "Health", "Open issues"],
        [150, 130, 80, 70, 69],
        performance.map((w) => [
          w.name,
          w.clientName,
          `${w.performanceScore}/100`,
          w.healthScore !== null ? String(w.healthScore) : "-",
          String(w.openIssues),
        ])
      );
    }

    sectionTitle("Issues fixed in period");
    if (snapshot.fixedIssues.length === 0) {
      paragraph("No issues were marked fixed during this period.");
    } else {
      table(
        ["Website", "Issue", "Severity", "Fixed at"],
        [120, 235, 60, 84],
        snapshot.fixedIssues.slice(0, 40).map((i) => [
          i.website,
          i.title,
          i.severity,
          i.fixedAt ? new Date(i.fixedAt).toLocaleDateString("en-US") : "-",
        ]),
        { colorColumn: 2 }
      );
    }

    const recommendations = snapshot.issues.filter((i) => i.aiRecommendation).slice(0, 10);
    sectionTitle("AI maintenance recommendations");
    paragraph(
      "The following recommendations are generated from verified scan evidence. Nexelt Website Manager Agent is read-only: no fixes, plugin updates or file changes were applied automatically."
    );
    recommendations.forEach((issue, index) => {
      ensure(70);
      doc.font("Helvetica-Bold").fontSize(8.5).fillColor(INK).text(`${index + 1}. ${clean(issue.website)} - ${clean(issue.title)}`);
      doc.font("Helvetica").fontSize(8).fillColor("#334155").text(clean(issue.aiRecommendation), 58, doc.y, {
        width: contentWidth - 10,
        lineGap: 1.5,
      });
      doc.moveDown(0.4);
    });

    doc.moveDown(0.8);
    doc.font("Helvetica-Oblique").fontSize(7.5).fillColor(MUTED).text(
      "This report is generated from automated checks and may contain checks that could not be verified (reported as SKIP). It does not replace manual review. Nexelt Website Manager Agent never modifies client websites.",
      48,
      doc.y,
      { width: contentWidth }
    );

    // Footer for every buffered page.
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc.page.margins.bottom = 0;
      doc.font("Helvetica").fontSize(7).fillColor(MUTED).text(
        `Nexelt Website Manager Agent maintenance report  |  ${new Date(snapshot.generatedAt).toLocaleDateString("en-US")}  |  Page ${i + 1} of ${range.count}`,
        48,
        footerY,
        { width: contentWidth, align: "center", lineBreak: false }
      );
      doc.page.margins.bottom = 48;
    }

    doc.end();
  });
}
