import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import SEO from "@/components/SEO";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { Loader2, Building2 } from "lucide-react";
import { usePortalAccess } from "@/hooks/usePortalAccess";
import { businessSignInDestination } from "@/lib/businessSignInDestination";

export default function BusinessLogin() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const { signIn } = useAuth();
  const portal = usePortalAccess();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { toast } = useToast();

  const next = searchParams.get("next") || searchParams.get("redirect");

  // Wait for the new session's entitlements, rather than routing with signed-out
  // or stale access immediately after signIn resolves.
  useEffect(() => {
    if (portal.signedIn && !portal.isLoading) {
      navigate(businessSignInDestination(next, portal.suiteAccess), { replace: true });
    }
  }, [portal.signedIn, portal.isLoading, portal.suiteAccess, next, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    const { error } = await signIn(email, password);
    if (error) {
      setIsLoading(false);
      toast({ title: "Sign-in failed", description: error.message, variant: "destructive" });
      return;
    }
  };

  return (
    <div className="min-h-screen flex flex-col">
      <SEO title="Business Sign In" description="Sign in to your WorldAML business account to manage subscriptions, invoices and quotes." noindex />
      <Header />
      <main className="flex-1 flex items-center justify-center px-4 py-16 bg-muted/20">
        <Card className="w-full max-w-md">
          <CardHeader>
            <div className="mx-auto mb-3 h-11 w-11 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
              <Building2 className="h-5 w-5" />
            </div>
            <CardTitle className="text-2xl text-center">Business sign in</CardTitle>
            <CardDescription className="text-center">
              Open your WorldAML workspace, or manage your products, invoices and quotes.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="email">Work email</Label>
                <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="password">Password</Label>
                <Input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
              </div>
              <Button type="submit" className="w-full" variant="accent" disabled={isLoading || portal.signedIn}>
                {(isLoading || portal.signedIn) && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {portal.signedIn ? "Opening your workspace…" : "Sign in"}
              </Button>
              <div className="text-center text-sm text-muted-foreground space-y-1">
                <p>No business account? <Link to="/business/signup" className="text-teal hover:underline">Create one</Link></p>
                <p><Link to="/forgot-password" className="hover:underline">Forgot your password?</Link></p>
                <p className="pt-2 border-t border-border mt-3">Looking for your courses? <Link to="/academy/login" className="text-teal hover:underline">Academy sign in</Link></p>
              </div>
            </form>
          </CardContent>
        </Card>
      </main>
      <Footer />
    </div>
  );
}
