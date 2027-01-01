import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import { Loader2, Plus, Save, Trash2, CreditCard, Users, GraduationCap, RefreshCw, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

interface Course {
  id: string;
  slug: string;
  title: string;
  description: string;
  category: string;
  difficulty: string;
  duration_minutes: number;
  cpd_hours: number;
  is_published: boolean;
  sort_order: number;
  price_eur_cents: number;
  stripe_product_id: string | null;
  stripe_price_id: string | null;
}

interface Tier {
  id: string;
  name: string;
  description: string | null;
  monthly_price_cents: number;
  stripe_price_id: string | null;
  max_customers: number;
  max_screenings_per_month: number;
  max_api_requests_per_day: number;
  features: string[];
  is_active: boolean;
  sort_order: number;
}

interface UserSub {
  id: string;
  user_id: string;
  tier_id: string;
  status: string;
  current_period_start: string | null;
  current_period_end: string | null;
}

interface Profile {
  user_id: string;
  email: string | null;
  full_name: string | null;
}

export default function AdminPricing({ area = "business" }: { area?: "business" | "academy" }) {
  const academyOnly = area === "academy";
  const { user } = useAuth();
  const [tiers, setTiers] = useState<Tier[]>([]);
  const [subs, setSubs] = useState<UserSub[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Tier | null>(null);
  const [editingCourse, setEditingCourse] = useState<Course | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [featureInput, setFeatureInput] = useState("");

  const fetchAll = async () => {
    setLoading(true);
    const [{ data: t }, { data: s }, { data: p }, { data: c }] = await Promise.all([
      supabase.from("admin_subscription_tiers").select("*").order("sort_order"),
      supabase.from("admin_user_subscriptions").select("*"),
      supabase.from("profiles").select("user_id, email, full_name"),
      supabase.rpc("admin_list_courses_with_stripe" as any),
    ]);
    setTiers((t || []).map((d: any) => ({ ...d, features: (d.features || []) as string[] })));
    setSubs((s || []) as UserSub[]);
    setProfiles((p || []) as Profile[]);
    setCourses((c || []) as Course[]);
    setLoading(false);
  };

  useEffect(() => { fetchAll(); }, []);

  const createNew = () => {
    setEditing({
      id: "", name: "", description: "", monthly_price_cents: 0, stripe_price_id: null,
      max_customers: 100, max_screenings_per_month: 500, max_api_requests_per_day: 1000,
      features: [], is_active: true, sort_order: tiers.length,
    });
    setFeatureInput("");
  };

  const newCourse = () => setEditingCourse({
    id: "", slug: "", title: "", description: "", category: "global", difficulty: "beginner",
    duration_minutes: 30, cpd_hours: 0, is_published: false, sort_order: courses.length,
    price_eur_cents: 2900, stripe_product_id: null, stripe_price_id: null,
  });

  const saveCourse = async () => {
    if (!editingCourse) return;
    if (!editingCourse.slug.trim() || !editingCourse.title.trim()) {
      toast.error("Slug and title are required"); return;
    }
    setSaving(true);
    const payload = {
      slug: editingCourse.slug.trim(),
      title: editingCourse.title.trim(),
      description: editingCourse.description,
      category: editingCourse.category,
      difficulty: editingCourse.difficulty,
      duration_minutes: editingCourse.duration_minutes,
      cpd_hours: editingCourse.cpd_hours,
      is_published: editingCourse.is_published,
      sort_order: editingCourse.sort_order,
      price_eur_cents: editingCourse.price_eur_cents,
    };
    const { error } = editingCourse.id
      ? await supabase.from("academy_courses").update(payload).eq("id", editingCourse.id)
      : await supabase.from("academy_courses").insert(payload);
    setSaving(false);
    if (error) { toast.error(error.message); return; }
    toast.success(editingCourse.id ? "Course saved" : "Course created");
    setEditingCourse(null);
    fetchAll();
  };

  const deleteCourse = async (id: string) => {
    if (!confirm("Delete this course? Existing purchases and progress remain.")) return;
    const { error } = await supabase.from("academy_courses").delete().eq("id", id);
    if (error) toast.error(error.message); else { toast.success("Deleted"); fetchAll(); }
  };

  const togglePublish = async (c: Course) => {
    const { error } = await supabase.from("academy_courses")
      .update({ is_published: !c.is_published }).eq("id", c.id);
    if (error) toast.error(error.message); else fetchAll();
  };

  const syncStripe = async (c: Course) => {
    if (c.price_eur_cents <= 0) { toast.error("Set a price first"); return; }
    setSyncingId(c.id);
    const { data, error } = await supabase.functions.invoke("admin-sync-course-stripe", {
      body: { courseId: c.id },
    });
    setSyncingId(null);
    if (error || (data as any)?.error) {
      toast.error((data as any)?.error || error?.message || "Sync failed");
      return;
    }
    toast.success("Synced to Stripe");
    fetchAll();
  };

  const addFeature = () => {
    if (!editing || !featureInput.trim()) return;
    setEditing({ ...editing, features: [...editing.features, featureInput.trim()] });
    setFeatureInput("");
  };

  const removeFeature = (idx: number) => {
    if (!editing) return;
    setEditing({ ...editing, features: editing.features.filter((_, i) => i !== idx) });
  };

  const saveTier = async () => {
    if (!editing || !editing.name.trim()) { toast.error("Name required"); return; }
    setSaving(true);
    const payload = {
      name: editing.name,
      description: editing.description,
      monthly_price_cents: editing.monthly_price_cents,
      stripe_price_id: editing.stripe_price_id,
      max_customers: editing.max_customers,
      max_screenings_per_month: editing.max_screenings_per_month,
      max_api_requests_per_day: editing.max_api_requests_per_day,
      features: editing.features as any,
      is_active: editing.is_active,
      sort_order: editing.sort_order,
    };
    if (editing.id) {
      const { error } = await supabase.from("admin_subscription_tiers").update(payload).eq("id", editing.id);
      if (error) toast.error("Failed to save"); else toast.success("Tier saved");
    } else {
      const { error } = await supabase.from("admin_subscription_tiers").insert(payload);
      if (error) toast.error("Failed to create"); else toast.success("Tier created");
    }
    setSaving(false);
    setEditing(null);
    fetchAll();
  };

  const deleteTier = async (id: string) => {
    await supabase.from("admin_subscription_tiers").delete().eq("id", id);
    toast.success("Tier deleted");
    fetchAll();
  };

  const assignTier = async (userId: string, tierId: string) => {
    const existing = subs.find(s => s.user_id === userId);
    if (existing) {
      await supabase.from("admin_user_subscriptions").update({ tier_id: tierId } as any).eq("id", existing.id);
    } else {
      await supabase.from("admin_user_subscriptions").insert({ user_id: userId, tier_id: tierId } as any);
    }
    toast.success("Subscription updated");
    fetchAll();
  };

  const subsPerTier = (tierId: string) => subs.filter(s => s.tier_id === tierId).length;

  return (
    <div className="p-6 space-y-5">
      <div className="flex items-center justify-between">
        <div><h1 className="text-xl font-bold text-foreground">{academyOnly ? "Courses & Pricing" : "Pricing & Limits"}</h1><p className="text-xs text-muted-foreground">{academyOnly ? "Manage Academy courses, prices and Stripe mappings" : "Manage subscription tiers and user subscriptions"}</p></div>
      </div>

      <Tabs defaultValue={academyOnly ? "courses" : "tiers"}>
        {!academyOnly && (
        <TabsList>
          <TabsTrigger value="tiers"><CreditCard className="w-3.5 h-3.5 mr-1" />Tiers</TabsTrigger>
          <TabsTrigger value="users"><Users className="w-3.5 h-3.5 mr-1" />User Subscriptions</TabsTrigger>
        </TabsList>
        )}

        {!academyOnly && (
        <div className="flex justify-end mt-3">
          <Button size="sm" variant="outline" onClick={createNew}><Plus className="w-3.5 h-3.5 mr-1" /> New Tier</Button>
        </div>
        )}

        {!academyOnly && (
        <TabsContent value="tiers" className="mt-4">
          {loading ? <div className="flex justify-center py-12"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div> : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {tiers.map(t => (
                <div key={t.id} className="bg-card rounded-xl border border-border p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-semibold text-foreground">{t.name}</h3>
                    <Badge variant={t.is_active ? "default" : "outline"} className="text-xs">{t.is_active ? "Active" : "Inactive"}</Badge>
                  </div>
                  <div className="text-2xl font-bold text-foreground">€{(t.monthly_price_cents / 100).toFixed(0)}<span className="text-sm font-normal text-muted-foreground">/mo</span></div>
                  <div className="text-xs text-muted-foreground space-y-1">
                    <div>Max Customers: <strong>{t.max_customers}</strong></div>
                    <div>Screenings/mo: <strong>{t.max_screenings_per_month}</strong></div>
                    <div>API Reqs/day: <strong>{t.max_api_requests_per_day}</strong></div>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {t.features.map((f, i) => <Badge key={i} variant="outline" className="text-xs">{f}</Badge>)}
                  </div>
                  <div className="text-xs text-muted-foreground">{subsPerTier(t.id)} subscribers</div>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" className="flex-1 h-7 text-xs" onClick={() => { setEditing(t); setFeatureInput(""); }}>Edit</Button>
                    <Button size="sm" variant="ghost" className="h-7 text-xs text-destructive" onClick={() => deleteTier(t.id)}><Trash2 className="w-3 h-3" /></Button>
                  </div>
                </div>
              ))}
              {tiers.length === 0 && <div className="col-span-full text-center py-12 text-sm text-muted-foreground">No subscription tiers yet.</div>}
            </div>
          )}
        </TabsContent>

        )}

        {!academyOnly && (
        <TabsContent value="users" className="mt-4">
          <div className="bg-card rounded-xl border border-border overflow-hidden">
            <table className="w-full text-sm">
              <thead><tr className="border-b border-border bg-muted/30">
                {["User", "Current Tier", "Status", "Assign Tier"].map(h => <th key={h} className="px-4 py-3 text-left text-xs font-semibold text-muted-foreground uppercase">{h}</th>)}
              </tr></thead>
              <tbody className="divide-y divide-border">
                {profiles.slice(0, 50).map(p => {
                  const sub = subs.find(s => s.user_id === p.user_id);
                  const tier = sub ? tiers.find(t => t.id === sub.tier_id) : null;
                  return (
                    <tr key={p.user_id} className="hover:bg-muted/20 transition-colors">
                      <td className="px-4 py-3"><div className="font-medium text-foreground text-sm">{p.full_name || "—"}</div><div className="text-xs text-muted-foreground">{p.email}</div></td>
                      <td className="px-4 py-3">{tier ? <Badge>{tier.name}</Badge> : <span className="text-xs text-muted-foreground">None</span>}</td>
                      <td className="px-4 py-3"><Badge variant="outline" className="text-xs">{sub?.status || "—"}</Badge></td>
                      <td className="px-4 py-3">
                        <select className="text-xs border border-border rounded px-2 py-1 bg-background" value={sub?.tier_id || ""} onChange={e => e.target.value && assignTier(p.user_id, e.target.value)}>
                          <option value="">Select tier…</option>
                          {tiers.filter(t => t.is_active).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </TabsContent>

        )}

        {/* Academy courses — Academy Admin only */}
        {academyOnly && (
        <TabsContent value="courses" className="mt-4 space-y-3">
          <div className="flex justify-end">
            <Button size="sm" onClick={newCourse}><Plus className="w-3.5 h-3.5 mr-1" /> New Course</Button>
          </div>
          {loading ? (
            <div className="flex justify-center py-12"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>
          ) : (
            <div className="bg-card rounded-xl border border-border overflow-hidden">
              <table className="w-full text-sm">
                <thead><tr className="border-b border-border bg-muted/30">
                  {["Course", "Price", "Stripe", "Status", "Actions"].map(h => (
                    <th key={h} className="px-4 py-3 text-left text-xs font-semibold text-muted-foreground uppercase">{h}</th>
                  ))}
                </tr></thead>
                <tbody className="divide-y divide-border">
                  {courses.map(c => (
                    <tr key={c.id} className="hover:bg-muted/20 transition-colors">
                      <td className="px-4 py-3">
                        <div className="font-medium text-foreground text-sm">{c.title}</div>
                        <div className="text-xs text-muted-foreground font-mono">{c.slug}</div>
                      </td>
                      <td className="px-4 py-3 text-foreground">
                        {c.price_eur_cents > 0 ? `€${(c.price_eur_cents / 100).toFixed(2)}` : <span className="text-muted-foreground">Free</span>}
                      </td>
                      <td className="px-4 py-3">
                        {c.stripe_price_id ? (
                          <a href={`https://dashboard.stripe.com/prices/${c.stripe_price_id}`} target="_blank" rel="noreferrer" className="text-xs text-primary hover:underline inline-flex items-center gap-1 font-mono">
                            {c.stripe_price_id.slice(0, 14)}… <ExternalLink className="w-3 h-3" />
                          </a>
                        ) : (
                          <span className="text-xs text-muted-foreground">Not synced</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <button onClick={() => togglePublish(c)} className="inline-flex">
                          <Badge variant={c.is_published ? "default" : "outline"} className="text-xs cursor-pointer">
                            {c.is_published ? "Published" : "Draft"}
                          </Badge>
                        </button>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex gap-1">
                          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setEditingCourse(c)}>Edit</Button>
                          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => syncStripe(c)} disabled={syncingId === c.id}>
                            {syncingId === c.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3 mr-1" />}
                            Sync Stripe
                          </Button>
                          <Button size="sm" variant="ghost" className="h-7 text-xs text-destructive" onClick={() => deleteCourse(c.id)}><Trash2 className="w-3 h-3" /></Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {courses.length === 0 && (
                    <tr><td colSpan={5} className="px-4 py-12 text-center text-sm text-muted-foreground">No courses yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </TabsContent>
        )}
      </Tabs>

      {/* Tier Editor */}
      <Dialog open={!!editing} onOpenChange={open => !open && setEditing(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>{editing?.id ? "Edit Tier" : "New Tier"}</DialogTitle></DialogHeader>
          {editing && (
            <div className="space-y-3">
              <div><label className="text-xs font-medium text-muted-foreground">Name</label><Input value={editing.name} onChange={e => setEditing({ ...editing, name: e.target.value })} /></div>
              <div><label className="text-xs font-medium text-muted-foreground">Description</label><Input value={editing.description || ""} onChange={e => setEditing({ ...editing, description: e.target.value })} /></div>
              <div><label className="text-xs font-medium text-muted-foreground">Monthly Price (cents)</label><Input type="number" value={editing.monthly_price_cents} onChange={e => setEditing({ ...editing, monthly_price_cents: parseInt(e.target.value) || 0 })} /></div>
              <div><label className="text-xs font-medium text-muted-foreground">Stripe Price ID</label><Input value={editing.stripe_price_id || ""} onChange={e => setEditing({ ...editing, stripe_price_id: e.target.value || null })} placeholder="price_..." /></div>
              <div className="grid grid-cols-3 gap-2">
                <div><label className="text-xs font-medium text-muted-foreground">Max Customers</label><Input type="number" value={editing.max_customers} onChange={e => setEditing({ ...editing, max_customers: parseInt(e.target.value) || 0 })} /></div>
                <div><label className="text-xs font-medium text-muted-foreground">Screenings/mo</label><Input type="number" value={editing.max_screenings_per_month} onChange={e => setEditing({ ...editing, max_screenings_per_month: parseInt(e.target.value) || 0 })} /></div>
                <div><label className="text-xs font-medium text-muted-foreground">API Reqs/day</label><Input type="number" value={editing.max_api_requests_per_day} onChange={e => setEditing({ ...editing, max_api_requests_per_day: parseInt(e.target.value) || 0 })} /></div>
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground">Features</label>
                <div className="flex gap-1 flex-wrap mt-1 mb-2">{editing.features.map((f, i) => <Badge key={i} variant="outline" className="text-xs cursor-pointer" onClick={() => removeFeature(i)}>{f} ×</Badge>)}</div>
                <div className="flex gap-1"><Input className="flex-1 h-8 text-xs" value={featureInput} onChange={e => setFeatureInput(e.target.value)} placeholder="Add feature" onKeyDown={e => e.key === "Enter" && addFeature()} /><Button size="sm" variant="outline" className="h-8" onClick={addFeature}><Plus className="w-3 h-3" /></Button></div>
              </div>
              <div className="flex items-center gap-2"><Switch checked={editing.is_active} onCheckedChange={v => setEditing({ ...editing, is_active: v })} /><span className="text-sm text-muted-foreground">Active</span></div>
            </div>
          )}
          <DialogFooter><Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button><Button onClick={saveTier} disabled={saving}>{saving && <Loader2 className="w-3 h-3 mr-1 animate-spin" />}<Save className="w-3.5 h-3.5 mr-1" />Save</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Course Editor */}
      <Dialog open={!!editingCourse} onOpenChange={open => !open && setEditingCourse(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>{editingCourse?.id ? "Edit Course" : "New Course"}</DialogTitle></DialogHeader>
          {editingCourse && (
            <div className="space-y-3 max-h-[70vh] overflow-y-auto pr-1">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Slug</label>
                  <Input value={editingCourse.slug} onChange={e => setEditingCourse({ ...editingCourse, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-") })} placeholder="aml-fundamentals" />
                </div>
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Sort order</label>
                  <Input type="number" value={editingCourse.sort_order} onChange={e => setEditingCourse({ ...editingCourse, sort_order: parseInt(e.target.value) || 0 })} />
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground">Title</label>
                <Input value={editingCourse.title} onChange={e => setEditingCourse({ ...editingCourse, title: e.target.value })} />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground">Description</label>
                <Textarea rows={3} value={editingCourse.description} onChange={e => setEditingCourse({ ...editingCourse, description: e.target.value })} />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Category</label>
                  <Input value={editingCourse.category} onChange={e => setEditingCourse({ ...editingCourse, category: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Difficulty</label>
                  <Input value={editingCourse.difficulty} onChange={e => setEditingCourse({ ...editingCourse, difficulty: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs font-medium text-muted-foreground">CPD hours</label>
                  <Input type="number" step="0.5" value={editingCourse.cpd_hours} onChange={e => setEditingCourse({ ...editingCourse, cpd_hours: parseFloat(e.target.value) || 0 })} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Duration (min)</label>
                  <Input type="number" value={editingCourse.duration_minutes} onChange={e => setEditingCourse({ ...editingCourse, duration_minutes: parseInt(e.target.value) || 0 })} />
                </div>
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Price (EUR cents)</label>
                  <Input type="number" value={editingCourse.price_eur_cents} onChange={e => setEditingCourse({ ...editingCourse, price_eur_cents: parseInt(e.target.value) || 0 })} placeholder="2900 = €29.00" />
                </div>
              </div>
              {editingCourse.id && (
                <div className="rounded-md border border-border bg-muted/20 p-3 text-xs space-y-1">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Stripe Product</span>
                    <span className="font-mono text-foreground">{editingCourse.stripe_product_id || "—"}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Stripe Price</span>
                    <span className="font-mono text-foreground">{editingCourse.stripe_price_id || "—"}</span>
                  </div>
                  <p className="text-muted-foreground pt-1">Save first, then click <strong>Sync Stripe</strong> on the row to push title and price to Stripe.</p>
                </div>
              )}
              <div className="flex items-center gap-2">
                <Switch checked={editingCourse.is_published} onCheckedChange={v => setEditingCourse({ ...editingCourse, is_published: v })} />
                <span className="text-sm text-muted-foreground">Published (visible in Academy)</span>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditingCourse(null)}>Cancel</Button>
            <Button onClick={saveCourse} disabled={saving}>
              {saving && <Loader2 className="w-3 h-3 mr-1 animate-spin" />}
              <Save className="w-3.5 h-3.5 mr-1" /> Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
