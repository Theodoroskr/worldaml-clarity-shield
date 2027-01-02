// Business Admin > Screening Product: set one client's package limits or grant
// a free extra allowance. Both go through admin-only, audited database actions.
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SCREENING_PLANS } from "@/lib/screeningPlans";

export interface ScreeningLimitsTarget {
  organisation_id: string;
  organisation_name: string | null;
  plan: string;
  search_quota_annual: number | null;
  monitor_quota: number | null;
  extra_searches?: number;
  extra_monitoring?: number;
}

/** Packages with fixed limits; Enterprise is negotiated, so it is typed in. */
export const LIMIT_PRESETS = SCREENING_PLANS.filter((p) => p.searchQuotaAnnual != null && p.monitorQuota != null);

/** Blank means unlimited; anything else must be a whole number of zero or more. */
export function parseLimit(value: string): number | null | undefined {
  const v = value.trim();
  if (v === "") return null;
  if (!/^\d{1,8}$/.test(v)) return undefined;
  return Number(v);
}

export default function ScreeningLimitsDialog({ target, onClose, onSaved }: {
  target: ScreeningLimitsTarget | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [preset, setPreset] = useState("custom");
  const [searches, setSearches] = useState("");
  const [monitors, setMonitors] = useState("");
  const [note, setNote] = useState("");
  const [kind, setKind] = useState<"searches" | "monitoring">("searches");
  const [quantity, setQuantity] = useState("");
  const [extraNote, setExtraNote] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!target) return;
    setSearches(target.search_quota_annual == null ? "" : String(target.search_quota_annual));
    setMonitors(target.monitor_quota == null ? "" : String(target.monitor_quota));
    const match = LIMIT_PRESETS.find((p) =>
      p.searchQuotaAnnual === target.search_quota_annual && p.monitorQuota === target.monitor_quota);
    setPreset(match?.key ?? "custom");
    setNote(""); setQuantity(""); setExtraNote(""); setKind("searches");
  }, [target]);

  const choosePreset = (key: string) => {
    setPreset(key);
    const p = LIMIT_PRESETS.find((x) => x.key === key);
    if (p) { setSearches(String(p.searchQuotaAnnual)); setMonitors(String(p.monitorQuota)); }
  };

  const saveLimits = async () => {
    if (!target) return;
    const s = parseLimit(searches), m = parseLimit(monitors);
    if (s === undefined || m === undefined) { toast.error("Enter whole numbers, or leave a field blank for unlimited."); return; }
    setSaving(true);
    const { error } = await supabase.rpc("admin_set_screening_limits" as never, {
      _organisation_id: target.organisation_id, _search_quota: s, _monitor_quota: m, _note: note.trim() || null,
    } as never);
    setSaving(false);
    if (error) { toast.error(error.message); return; }
    toast.success("Package limits updated");
    onSaved(); onClose();
  };

  const grantExtra = async () => {
    if (!target) return;
    const q = parseLimit(quantity);
    if (!q) { toast.error("Enter how many to add (a whole number above zero)."); return; }
    setSaving(true);
    const { error } = await supabase.rpc("admin_grant_screening_extra" as never, {
      _organisation_id: target.organisation_id, _kind: kind, _quantity: q, _note: extraNote.trim() || null,
    } as never);
    setSaving(false);
    if (error) { toast.error(error.message); return; }
    toast.success("Extra allowance added");
    onSaved(); onClose();
  };

  return (
    <Dialog open={!!target} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Screening limits — {target?.organisation_name ?? "Client"}</DialogTitle>
          <DialogDescription>
            Current plan: <span className="capitalize">{target?.plan ?? "—"}</span>. Changes apply immediately and are recorded in the audit log.
          </DialogDescription>
        </DialogHeader>
        <Tabs defaultValue="package">
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="package">Package limits</TabsTrigger>
            <TabsTrigger value="extra">Add extra allowance</TabsTrigger>
          </TabsList>

          <TabsContent value="package" className="space-y-4 pt-2">
            <div className="space-y-1.5">
              <Label htmlFor="limits-preset">Package</Label>
              <Select value={preset} onValueChange={choosePreset}>
                <SelectTrigger id="limits-preset"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {LIMIT_PRESETS.map((p) => (
                    <SelectItem key={p.key} value={p.key}>
                      {p.name} — {p.searchQuotaAnnual?.toLocaleString()} searches, {p.monitorQuota?.toLocaleString()} monitored
                    </SelectItem>
                  ))}
                  <SelectItem value="custom">Custom limits</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="limits-searches">Searches per year</Label>
                <Input id="limits-searches" inputMode="numeric" value={searches} placeholder="Unlimited"
                  onChange={(e) => { setSearches(e.target.value); setPreset("custom"); }} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="limits-monitors">Monitored entities</Label>
                <Input id="limits-monitors" inputMode="numeric" value={monitors} placeholder="Unlimited"
                  onChange={(e) => { setMonitors(e.target.value); setPreset("custom"); }} />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">Leave a field blank for unlimited. Extra packs are added on top of these limits.</p>
            <div className="space-y-1.5">
              <Label htmlFor="limits-note">Reason (optional)</Label>
              <Textarea id="limits-note" rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
            <Button onClick={saveLimits} disabled={saving} className="w-full">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save package limits"}
            </Button>
          </TabsContent>

          <TabsContent value="extra" className="space-y-4 pt-2">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="extra-kind">Add to</Label>
                <Select value={kind} onValueChange={(v) => setKind(v as "searches" | "monitoring")}>
                  <SelectTrigger id="extra-kind"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="searches">Screening searches</SelectItem>
                    <SelectItem value="monitoring">Monitored entities</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="extra-quantity">How many</Label>
                <Input id="extra-quantity" inputMode="numeric" value={quantity} placeholder="e.g. 100"
                  onChange={(e) => setQuantity(e.target.value)} />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              Free of charge, on top of the package, until the client's plan year ends (12 months when no renewal date is set).
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="extra-note">Reason (optional)</Label>
              <Textarea id="extra-note" rows={2} maxLength={300} value={extraNote} onChange={(e) => setExtraNote(e.target.value)} />
            </div>
            <Button onClick={grantExtra} disabled={saving} className="w-full">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Add extra allowance"}
            </Button>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
