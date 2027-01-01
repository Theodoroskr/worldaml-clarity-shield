import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useRegion } from "@/contexts/RegionContext";
import { convertEurCents, formatPrice, REGION_TO_CURRENCY } from "@/lib/academyFx";
import { openExternalCheckout, readEdgeFunctionError } from "@/lib/openExternalCheckout";
import { Button } from "@/components/ui/button";
import { FileDown } from "lucide-react";

export default function CertificatePdfActions({ token }: { token: string }) {
  const { user } = useAuth();
  const { region } = useRegion();
  const currency = REGION_TO_CURRENCY[region] ?? "eur";
  const [params] = useSearchParams();
  const client = useQueryClient();
  const key = ["certificate-pdf-access", token, user?.id];
  const invoke = async (action: string, extra = {}) => {
    const { data, error } = await supabase.functions.invoke("academy-certificate", { body: { action, token, currency, ...extra } });
    if (error) throw new Error(await readEdgeFunctionError(error) ?? "Could not complete your certificate request. Please try again.");
    if (data?.error) throw new Error(data.error);
    return data;
  };
  const status = useQuery({ queryKey: key, queryFn: () => invoke("status"), retry: false });
  const sessionId = params.get("session_id");
  const verification = useQuery({
    queryKey: ["certificate-payment-verification", token, sessionId, user?.id],
    queryFn: async () => {
      const data = await invoke("verify", { sessionId });
      await client.invalidateQueries({ queryKey: key });
      return data;
    }, enabled: !!user && !!sessionId && params.get("certificate_purchase") === "success", retry: false,
  });
  const action = useMutation({ mutationFn: async () => {
    if (!status.data?.pdfAvailable && !verification.data?.pdfAvailable) {
      const data = await invoke("checkout");
      if (data.url) { openExternalCheckout(data.url); return; }
      if (!data.pdfAvailable) throw new Error("Checkout could not be opened. Please try again.");
    }
    const data = await invoke("download");
    if (!data.pdf) throw new Error("Your PDF could not be downloaded. Please try again.");
    const bytes = Uint8Array.from(atob(data.pdf), c => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    const link = document.createElement("a"); link.href = url; link.download = data.filename; link.click();
    URL.revokeObjectURL(url);
    await client.invalidateQueries({ queryKey: key });
  } });
  const available = status.data?.pdfAvailable || verification.data?.pdfAvailable;
  const error = action.error || verification.error || status.error;
  const price = formatPrice(convertEurCents(499, currency), currency);
  return <div className="w-full text-center space-y-3">
    {status.isPending ? <p className="text-body-sm text-muted-foreground">Checking PDF access...</p> :
      available ? <Button onClick={() => action.mutate()} disabled={action.isPending}>
        <FileDown className="h-4 w-4 mr-2" />{action.isPending ? "Preparing PDF..." : "Download Certificate (PDF)"}
      </Button> : !user ? <Button asChild><Link to={`/academy/login?redirect=${encodeURIComponent(`/academy/certificate/${token}${sessionId ? `?certificate_purchase=success&session_id=${encodeURIComponent(sessionId)}` : ""}`)}`}>Sign in to get PDF — {price}</Link></Button> :
      status.data?.owner ? <Button onClick={() => action.mutate()} disabled={action.isPending || verification.isFetching || !!status.error}>
        <FileDown className="h-4 w-4 mr-2" />{action.isPending ? "Opening checkout..." : verification.isFetching ? "Confirming payment..." : `Get verified PDF — ${price}`}
      </Button> : <p className="text-body-sm text-muted-foreground">The learner can sign in to purchase their PDF certificate.</p>}
    {!available && <p className="text-body-sm text-muted-foreground">Optional PDF upgrade: {price} once per certificate. Learning, your badge and online verification stay free. Paid-course and Annual Pass awards include the PDF; previously issued awards stay free.</p>}
    {params.get("certificate_purchase") === "cancelled" && !available && <p role="status" className="text-body-sm text-muted-foreground">Checkout was cancelled. You can try again; your badge remains free.</p>}
    {verification.data?.pdfAvailable && <p role="status" className="text-body-sm text-primary">Payment confirmed. Your PDF is ready to download.</p>}
    {error && <div role="alert" className="text-body-sm text-destructive">{error.message} {verification.error && <Button variant="outline" onClick={() => verification.refetch()}>Check payment again</Button>}{status.error && <Button variant="outline" onClick={() => status.refetch()}>Retry PDF access</Button>}</div>}
  </div>;
}
