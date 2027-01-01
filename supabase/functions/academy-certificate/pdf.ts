import { jsPDF } from "npm:jspdf@4.2.1";

export async function certificatePdf(cert: any, course: any): Promise<string> {
    const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
    // Built-in PDF fonts lack characters like ł, ś, ž, ő — embed Unicode fonts.
    let nameFont: [string, string] = ["times", "bolditalic"];
    let textFont: [string, string] = ["helvetica", "normal"];
    try {
      const load = async (url: string) => {
        const buf = new Uint8Array(await (await fetch(url)).arrayBuffer());
        let bin = "";
        for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
        return btoa(bin);
      };
      const [serif, sans] = await Promise.all([
        load("https://worldaml.com/fonts/NotoSerif-BoldItalic.ttf"),
        load("https://worldaml.com/fonts/NotoSans-Regular.ttf"),
      ]);
      doc.addFileToVFS("NotoSerif-BoldItalic.ttf", serif);
      doc.addFont("NotoSerif-BoldItalic.ttf", "NotoSerif", "bolditalic");
      doc.addFileToVFS("NotoSans-Regular.ttf", sans);
      doc.addFont("NotoSans-Regular.ttf", "NotoSans", "normal");
      nameFont = ["NotoSerif", "bolditalic"];
      textFont = ["NotoSans", "normal"];
    } catch { /* fall back to built-in fonts */ }
    const w = 297, h = 210;
    const title = course?.title || "Course";
    const score = cert?.score || 0;
    const cpd = course?.cpd_hours || 0;
    const issuedDate = cert?.issued_at ? new Date(cert.issued_at).toLocaleDateString("en-GB", { day: "2-digit", month: "long", year: "numeric", timeZone: "UTC" }) : "";
    const certId = cert?.share_token?.toUpperCase() || "";

    // Background
    doc.setFillColor(30, 58, 95); // navy
    doc.rect(0, 0, w, h, "F");

    // Inner white card
    const mx = 18, my = 14;
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(mx, my, w - mx * 2, h - my * 2, 4, 4, "F");

    // Decorative top accent bar
    doc.setFillColor(13, 148, 136); // teal
    doc.rect(mx, my, w - mx * 2, 3, "F");

    // Logo
    try {
      const logo = new Uint8Array(await (await fetch("https://worldaml.com/__l5e/assets-v1/5171cbe2-0eab-4788-8d99-9c4973a8526b/worldaml-logo-dark.png")).arrayBuffer());
      doc.addImage(logo, "PNG", w / 2 - 22, 18, 44, 14);
    } catch { /* logo optional */ }

    // Header
    doc.setFont("helvetica", "bold");
    doc.setFontSize(20);
    doc.setTextColor(30, 58, 95);
    doc.text("WorldAML Academy", w / 2, 40, { align: "center" });

    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.setTextColor(120, 120, 120);
    doc.text("Compliance Education & Certification", w / 2, 46, { align: "center" });

    // Divider
    doc.setDrawColor(200, 200, 200);
    doc.line(w / 2 - 30, 52, w / 2 + 30, 52);

    // Certificate of Completion
    doc.setFont("helvetica", "normal");
    doc.setFontSize(11);
    doc.setTextColor(120, 120, 120);
    doc.text("CERTIFICATE OF COMPLETION", w / 2, 62, { align: "center" });

    // Course title
    doc.setFont("helvetica", "bold");
    doc.setFontSize(18);
    doc.setTextColor(30, 30, 30);
    doc.text(title, w / 2, 74, { align: "center", maxWidth: w - 80 });

    // "This certifies that"
    doc.setFont("helvetica", "normal");
    doc.setFontSize(11);
    doc.setTextColor(120, 120, 120);
    doc.text("This certifies that", w / 2, 90, { align: "center" });

    // Holder name
    doc.setFont(...nameFont);
    doc.setFontSize(28);
    doc.setTextColor(13, 148, 136);
    doc.text(cert?.holder_name || "", w / 2, 104, { align: "center" });

    // Description
    doc.setFont(...textFont);
    doc.setFontSize(11);
    doc.setTextColor(80, 80, 80);
    const desc = `has successfully completed the "${title}" course at WorldAML Academy with a score of ${score}%.`;
    doc.text(desc, w / 2, 118, { align: "center", maxWidth: w - 80 });

    // CPD hours
    if (cpd > 0) {
      doc.setFontSize(10);
      doc.setTextColor(13, 148, 136);
      doc.text(`Accredited for ${cpd} CPD Hour${cpd !== 1 ? "s" : ""}`, w / 2, 132, { align: "center" });
    }

    // Footer info
    const footerY = h - my - 20;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(140, 140, 140);
    doc.text(`Issued: ${issuedDate}`, w / 2 - 50, footerY, { align: "center" });
    doc.text(`ID: ${certId}`, w / 2 + 50, footerY, { align: "center" });

    // Verified badge
    doc.setFillColor(13, 148, 136);
    doc.circle(w / 2, footerY + 10, 3, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(5);
    doc.text("✓", w / 2, footerY + 11.5, { align: "center" });
    doc.setTextColor(100, 100, 100);
    doc.setFontSize(8);
    doc.text("Verified • www.worldaml.com/academy", w / 2, footerY + 18, { align: "center" });

    return doc.output("datauristring").split(",")[1];
}
