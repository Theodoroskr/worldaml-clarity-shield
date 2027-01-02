import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useOrganisation } from "@/hooks/useOrganisation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/use-toast";
import { ArrowLeft, Loader2 } from "lucide-react";
import { callCra, CRA_LIST_KEY, type CraSubjectType } from "@/lib/suite/cra";

interface CustomerRow { id: string; name: string; type: string; country: string | null }

export default function SuiteRiskAssessmentNew() {
  const { orgId } = useOrganisation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const mode = params.get("mode") === "new" ? "new" : "existing";
  const search = params.get("q") ?? "";
  const preselected = params.get("customer") ?? "";

  const [selected, setSelected] = useState(preselected);
  const [type, setType] = useState<CraSubjectType>("individual");
  const [name, setName] = useState("");
  const [country, setCountry] = useState("");
  const [email, setEmail] = useState("");

  const customers = useQuery({
    queryKey: ["cra-customer-search", orgId, search],
    enabled: !!orgId && mode === "existing",
    queryFn: async () => {
      let query = supabase.from("suite_customers").select("id, name, type, country")
        .eq("organisation_id", orgId!).order("name").order("id").limit(25);
      if (search.trim()) query = query.ilike("name", `%${search.trim().replace(/[%_]/g, "")}%`);
      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []) as CustomerRow[];
    },
  });

  const create = useMutation({
    mutationFn: () =>
      callCra<{ id: string; existing: boolean }>(
        mode === "existing"
          ? { action: "create", customer_id: selected }
          : { action: "create", customer: { type, name: name.trim(), country: country.trim().toUpperCase(), email: email.trim() } },
      ),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: CRA_LIST_KEY });
      if (res.existing) toast({ title: "This customer already has an open assessment", description: "It has been opened for you." });
      navigate(`/suite/risk-assessments/${res.id}`);
    },
    onError: (e: Error) => toast({ title: "Could not start the assessment", description: e.message, variant: "destructive" }),
  });

  const setParam = (key: string, value: string | null) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (!value) next.delete(key); else next.set(key, value);
      return next;
    }, { replace: true });

  const valid = mode === "existing"
    ? !!selected
    : name.trim().length >= 2 && /^[A-Za-z]{2}$/.test(country.trim()) && (!email.trim() || /^\S+@\S+\.\S+$/.test(email.trim()));

  return (
    <div className="p-4 md:p-6 max-w-2xl space-y-5">
      <Link to="/suite/risk-assessments" className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="w-4 h-4 mr-1" />All assessments
      </Link>
      <div>
        <h1 className="text-xl font-bold text-foreground">New risk assessment</h1>
        <p className="text-sm text-muted-foreground mt-1">Choose who you are assessing. You will answer the questions on the next screen.</p>
      </div>

      <div className="flex gap-2">
        <Button variant={mode === "existing" ? "default" : "outline"} size="sm" onClick={() => setParam("mode", null)}>Existing customer</Button>
        <Button variant={mode === "new" ? "default" : "outline"} size="sm" onClick={() => setParam("mode", "new")}>New customer</Button>
      </div>

      <Card className="p-5 space-y-4">
        {mode === "existing" ? (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="cra-search">Find a customer</Label>
              <Input id="cra-search" placeholder="Search by name" value={search} onChange={(e) => setParam("q", e.target.value)} />
            </div>
            {customers.isLoading ? (
              <p className="text-sm text-muted-foreground flex items-center"><Loader2 className="w-4 h-4 animate-spin mr-2" />Loading…</p>
            ) : customers.isError ? (
              <p className="text-sm text-destructive">Customers could not be loaded.</p>
            ) : (customers.data ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">No customers found. Switch to “New customer” to add one.</p>
            ) : (
              <ul className="divide-y divide-border border border-border rounded-lg max-h-72 overflow-y-auto">
                {customers.data!.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      aria-pressed={selected === c.id}
                      onClick={() => setSelected(c.id)}
                      className={`w-full text-left px-3 py-2.5 text-sm flex items-center justify-between gap-3 hover:bg-muted/50 ${selected === c.id ? "bg-primary/10" : ""}`}
                    >
                      <span className="font-medium text-foreground truncate">{c.name}</span>
                      <span className="text-xs text-muted-foreground shrink-0">
                        {c.type === "business" ? "Company" : "Individual"}{c.country ? ` · ${c.country}` : ""}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <>
            <div className="space-y-1.5">
              <Label>Customer type</Label>
              <Select value={type} onValueChange={(v) => setType(v as CraSubjectType)}>
                <SelectTrigger aria-label="Customer type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="individual">Individual</SelectItem>
                  <SelectItem value="business">Company</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cra-name">{type === "business" ? "Company name" : "Full name"}</Label>
              <Input id="cra-name" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="grid sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="cra-country">{type === "business" ? "Country of incorporation" : "Country of residence"}</Label>
                <Input id="cra-country" placeholder="Two-letter code, e.g. CY" value={country} maxLength={2}
                  onChange={(e) => setCountry(e.target.value.toUpperCase())} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cra-email">Email (optional)</Label>
                <Input id="cra-email" type="email" value={email} maxLength={255} onChange={(e) => setEmail(e.target.value)} />
              </div>
            </div>
          </>
        )}
        <Button disabled={!valid || create.isPending} onClick={() => create.mutate()}>
          {create.isPending && <Loader2 className="w-4 h-4 animate-spin mr-2" />}Start assessment
        </Button>
      </Card>
    </div>
  );
}
