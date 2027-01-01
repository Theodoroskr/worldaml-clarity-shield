import AcademyNextWorkshop from "@/components/academy/AcademyNextWorkshop";
import { useParams, Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import SEO from "@/components/SEO";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { Button } from "@/components/ui/button";
import { Award, Linkedin, Share2, ArrowLeft, CheckCircle, BookOpen, ExternalLink, Copy, Download, FileDown } from "lucide-react";
import { jsPDF } from "jspdf";
import { format } from "date-fns";
import { useToast } from "@/hooks/use-toast";
import worldAmlLogo from "@/assets/worldaml-logo-dark.png.asset.json";

const PUBLISHED_ORIGIN = "https://worldaml.com";
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;

const AcademyCertificate = () => {
  const { token } = useParams();
  const { toast } = useToast();

  const { data: cert, isLoading } = useQuery({
    queryKey: ["academy-certificate", token],
    queryFn: async () => {
      const { data, error } = await supabase
        .rpc("get_certificate_by_token", { _token: token! });
      if (error) throw error;
      return data as any;
    },
  });

  const course = cert?.academy_courses as any;
  const certificateUrl = `${PUBLISHED_ORIGIN}/academy/certificate/${token}`;
  const shareUrl = `${SUPABASE_URL}/functions/v1/certificate-og?token=${token}`;
  const shareText = course ? `I just earned my "${course.title}" certificate from WorldAML Academy! 🎓` : "";

  const shareLinkedIn = () => {
    const url = `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(shareUrl)}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const shareX = () => {
    const url = `https://x.com/intent/tweet?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(shareUrl)}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast({ title: "Link copied!", description: "Certificate link copied to clipboard." });
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = shareUrl;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      document.body.removeChild(textarea);
      toast({ title: "Link copied!", description: "Certificate link copied to clipboard." });
    }
  };

  const nativeShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: shareText, url: shareUrl });
      } catch { /* user cancelled */ }
    }
  };

  const downloadCertificatePDF = async () => {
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
        load("/fonts/NotoSerif-BoldItalic.ttf"),
        load("/fonts/NotoSans-Regular.ttf"),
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
    const issuedDate = cert?.issued_at ? format(new Date(cert.issued_at), "dd MMMM yyyy") : "";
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
      doc.addImage(worldAmlLogo.url, "PNG", w / 2 - 22, 18, 44, 14);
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

    doc.save(`WorldAML-Certificate-${course?.slug || "certificate"}.pdf`);
  };

  const downloadBadge = () => {
    const title = course?.title || "Course";
    const score = cert?.score || 0;
    const cpd = course?.cpd_hours || 0;
    const cpdText = cpd > 0 ? ` • ${cpd} CPD` : "";

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="120" viewBox="0 0 480 120">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#1a365d"/>
          <stop offset="100%" stop-color="#2563eb"/>
        </linearGradient>
      </defs>
      <rect width="480" height="120" rx="16" fill="url(#bg)"/>
      <text x="60" y="48" font-family="Arial,sans-serif" font-size="18" font-weight="bold" fill="white">${title.replace(/&/g,"&amp;").replace(/</g,"&lt;")}</text>
      <text x="60" y="72" font-family="Arial,sans-serif" font-size="13" fill="rgba(255,255,255,0.85)">WorldAML Academy • ${score}%${cpdText}</text>
      <text x="60" y="96" font-family="Arial,sans-serif" font-size="11" fill="rgba(255,255,255,0.6)">Verified Certificate</text>
      <circle cx="28" cy="60" r="16" fill="rgba(255,255,255,0.15)"/>
      <text x="28" y="65" font-family="Arial,sans-serif" font-size="16" fill="white" text-anchor="middle">🎓</text>
      <circle cx="452" cy="60" r="12" fill="rgba(255,255,255,0.15)"/>
      <text x="452" y="65" font-family="Arial,sans-serif" font-size="14" fill="#4ade80" text-anchor="middle">✓</text>
    </svg>`;

    const canvas = document.createElement("canvas");
    canvas.width = 960;
    canvas.height = 240;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const img = new Image();
    img.onload = () => {
      ctx.drawImage(img, 0, 0, 960, 240);
      const link = document.createElement("a");
      link.download = `worldaml-badge-${course?.slug || "certificate"}.png`;
      link.href = canvas.toDataURL("image/png");
      link.click();
    };
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  };

  if (isLoading) {
    return (
      <div className="min-h-screen flex flex-col">
        <Header />
        <main className="flex-1 flex items-center justify-center">
          <p className="text-muted-foreground">Loading certificate...</p>
        </main>
        <Footer />
      </div>
    );
  }

  if (!cert) {
    return (
      <div className="min-h-screen flex flex-col">
        <Header />
        <main className="flex-1 flex items-center justify-center">
          <div className="text-center">
            <h1 className="text-headline text-foreground mb-4">Certificate Not Found</h1>
            <Button asChild><Link to="/academy">Browse Academy</Link></Button>
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col">
      <SEO
       title={`${cert.holder_name} — ${course?.title} Certificate`}
        description={`${cert.holder_name} earned the ${course?.title} certificate from WorldAML Academy with a score of ${cert.score}%.`}
        canonical={`/academy/certificate/${token}`}
      />
      <Header />
      <main className="flex-1">
        <section className="section-padding bg-background">
          <div className="container-enterprise">
            <Link to="/academy" className="text-muted-foreground text-body-sm hover:text-foreground inline-flex items-center gap-1 mb-8">
              <ArrowLeft className="h-4 w-4" /> Back to Academy
            </Link>

            <div className="max-w-3xl mx-auto">
              {/* Celebration Banner */}
              <div className="mb-6 p-5 rounded-2xl bg-gradient-to-r from-emerald-50 via-teal-50 to-emerald-50 border border-emerald-200/60 text-center">
                <Award className="h-10 w-10 text-emerald-600 mx-auto mb-2" />
                <h2 className="text-2xl font-bold text-emerald-900 mb-1">Congratulations, {cert.holder_name}!</h2>
                <p className="text-emerald-700 text-body-sm">You've earned a verified certificate in <strong>{course?.title}</strong>.</p>
              </div>

              {/* Certificate Card */}
              <div className="relative rounded-2xl border-2 border-primary/20 bg-gradient-to-br from-white via-secondary/20 to-white p-8 md:p-12 text-center shadow-lg">
                {/* Decorative corners */}
                <div className="absolute top-4 left-4 w-8 h-8 border-t-2 border-l-2 border-primary/30 rounded-tl-lg" />
                <div className="absolute top-4 right-4 w-8 h-8 border-t-2 border-r-2 border-primary/30 rounded-tr-lg" />
                <div className="absolute bottom-4 left-4 w-8 h-8 border-b-2 border-l-2 border-primary/30 rounded-bl-lg" />
                <div className="absolute bottom-4 right-4 w-8 h-8 border-b-2 border-r-2 border-primary/30 rounded-br-lg" />

                <div className="mb-6">
                  <img src={worldAmlLogo.url} alt="WorldAML" width={296} height={106} className="h-12 w-auto mx-auto mb-4" />
                  <h3 className="text-2xl font-bold text-primary tracking-tight">WorldAML Academy</h3>
                  <p className="text-body-sm text-muted-foreground">Compliance Education &amp; Certification</p>
                  <div className="w-16 h-px bg-border mx-auto mt-4 mb-4" />
                  <p className="text-caption uppercase tracking-widest text-muted-foreground font-semibold mb-1">
                    Certificate of Completion
                  </p>
                  <h1 className="text-headline text-foreground">{course?.title}</h1>
                </div>

                <p className="text-body text-muted-foreground mb-1">This certifies that</p>
                <h2 className="text-display text-primary mb-4" style={{ fontFamily: "Georgia, serif" }}>
                  {cert.holder_name}
                </h2>

                <p className="text-body text-muted-foreground mb-2">
                  has successfully completed the <strong>{course?.title}</strong> course
                  at WorldAML Academy with a score of <strong>{cert.score}%</strong>.
                </p>

                {course?.cpd_hours > 0 && (
                  <div className="inline-flex items-center gap-1.5 bg-secondary/40 text-foreground rounded-full px-4 py-1.5 text-body-sm font-medium mb-6">
                    <BookOpen className="h-4 w-4 text-primary" />
                    Accredited for {course.cpd_hours} CPD Hour{course.cpd_hours !== 1 ? "s" : ""}
                  </div>
                )}

                <div className="flex items-center justify-center gap-6 text-body-sm text-muted-foreground">
                  <span className="flex items-center gap-1">
                    <CheckCircle className="h-4 w-4 text-emerald-500" />
                    Verified
                  </span>
                  <span>Issued: {format(new Date(cert.issued_at), "dd MMMM yyyy")}</span>
                  <span>ID: {cert.share_token.toUpperCase()}</span>
                </div>

                <div className="mt-4 pt-4 border-t border-border flex items-center justify-center gap-2">
                  <Award className="h-4 w-4 text-accent" />
                  <p className="text-caption text-muted-foreground">
                    WorldAML Academy — www.worldaml.com/academy
                  </p>
                </div>
              </div>

              {/* Primary CTA: Share on LinkedIn */}
              <div className="mt-8 p-8 rounded-2xl bg-gradient-to-br from-[#0A66C2]/5 to-[#0A66C2]/10 border border-[#0A66C2]/20 text-center">
                <Linkedin className="h-8 w-8 text-[#0A66C2] mx-auto mb-3" />
                <h3 className="text-subtitle font-semibold text-foreground mb-2">Share Your Achievement</h3>
                <p className="text-body-sm text-muted-foreground mb-5 max-w-lg mx-auto">
                  Let your network know you've earned a compliance certificate. Each share strengthens your professional profile and helps other compliance professionals discover WorldAML Academy.
                </p>

                <div className="bg-white rounded-lg border border-border p-4 mb-5 text-left max-w-lg mx-auto">
                  <p className="text-body-sm text-foreground italic leading-relaxed">
                    "{shareText}"
                  </p>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(shareText);
                      toast({ title: "Copied!", description: "Post text copied to clipboard." });
                    }}
                    className="mt-2 text-xs text-primary font-medium hover:underline"
                  >
                    Copy suggested post
                  </button>
                </div>

                <Button
                  size="lg"
                  className="bg-[#0A66C2] hover:bg-[#084a8c] text-white border-0 px-8 h-12 text-body"
                  onClick={shareLinkedIn}
                >
                  <Linkedin className="h-5 w-5 mr-2" />
                  Share on LinkedIn
                </Button>
              </div>

              {/* Shareable Badge Preview */}
              <div className="mt-6 p-6 rounded-xl border border-border bg-muted/30 text-center">
                <p className="text-body-sm font-semibold text-foreground mb-3">Badge Preview</p>
                <div className="inline-flex items-center gap-3 bg-primary text-primary-foreground rounded-lg px-5 py-3 shadow-md">
                  <Award className="h-6 w-6 shrink-0" />
                  <div className="text-left">
                    <p className="text-sm font-bold leading-tight">{course?.title}</p>
                    <p className="text-xs opacity-80">WorldAML Academy • {cert.score}%{course?.cpd_hours > 0 ? ` • ${course.cpd_hours} CPD` : ""}</p>
                  </div>
                  <CheckCircle className="h-5 w-5 shrink-0 opacity-80" />
                </div>
                <p className="text-caption text-muted-foreground mt-3">
                  Download this badge for your email signature or resume
                </p>
              </div>

              {/* Secondary Actions */}
              <div className="mt-6 flex flex-wrap justify-center gap-3">
                <Button variant="default" onClick={downloadCertificatePDF}>
                  <FileDown className="h-4 w-4 mr-2" />
                  Download Certificate (PDF)
                </Button>
                <Button variant="outline" onClick={downloadBadge}>
                  <Download className="h-4 w-4 mr-2" />
                  Download Badge
                </Button>
                <Button variant="outline" onClick={shareX}>
                  <ExternalLink className="h-4 w-4 mr-2" />
                  Share on X
                </Button>
                <Button variant="outline" onClick={copyLink}>
                  <Copy className="h-4 w-4 mr-2" />
                  Copy Link
                </Button>
                {typeof navigator !== "undefined" && navigator.share && (
                  <Button variant="outline" onClick={nativeShare}>
                    <Share2 className="h-4 w-4 mr-2" />
                    Share
                  </Button>
                )}
              </div>

              <p className="text-center text-caption text-muted-foreground mt-6">
                This certificate can be verified by anyone at this URL. Employers and recruiters can validate your credential instantly.
              </p>
            </div>
          </div>
        </section>
        <div className="container-enterprise pb-8"><AcademyNextWorkshop courseSlug={course.slug} /></div>
      </main>
      <Footer />
    </div>
  );
};

export default AcademyCertificate;
