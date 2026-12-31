import { useState, useEffect } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowRight, Check, Send } from "lucide-react";
import SEO from "@/components/SEO";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { useToast } from "@/hooks/use-toast";
import { getWebAttribution } from "@/lib/webAttribution";
import HoneypotField from "@/components/forms/HoneypotField";
import { honeypotValue } from "@/lib/honeypot";
import HumanVerificationField, { type HumanVerificationValue } from "@/components/forms/HumanVerificationField";
import { isWorkEmail, WORK_EMAIL_ERROR } from "@/lib/workEmail";


const products = [
  {
    id: "worldaml-suite",
    name: "WorldAML Suite",
    description: "Compliance platform for KYC, KYB, AML screening, and monitoring",
    category: "Platform",
  },
  {
    id: "worldaml-api",
    name: "WorldAML API",
    description: "Programmatic access to screening and monitoring capabilities",
    category: "Platform",
  },
  {
    id: "worldid",
    name: "WorldID",
    description: "Digital identity verification with document authentication and liveness detection",
    category: "Platform",
  },
  {
    id: "worldcompliance",
    name: "WorldCompliance®",
    description: "Global screening data from LexisNexis Risk Solutions",
    category: "Data Source",
  },
  {
    id: "bridger-xg",
    name: "Bridger Insight XG®",
    description: "Screening and decisioning engine from LexisNexis",
    category: "Data Source",
  },
  {
    id: "academy-team",
    name: "Academy — Team Plan",
    description: "Bulk seats (5+) with 20% discount, invoice / PO billing and admin dashboard",
    category: "Training",
  },
  {
    id: "worldaml-advisory",
    name: "WorldAML Advisory",
    description: "MLRO-led advisory for EWRA, AML policies, AMLCO reports, regulator questionnaires, internal audit and VMLRO support",
    category: "Advisory",
  },
];

const ContactSales = () => {
  const { toast } = useToast();
  const [searchParams] = useSearchParams();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [selectedProducts, setSelectedProducts] = useState<string[]>([]);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [termsError, setTermsError] = useState<string | null>(null);
  const [marketingConsent, setMarketingConsent] = useState(false);
  const [referralCode, setReferralCode] = useState("");


  const [formData, setFormData] = useState({
    firstName: "",
    lastName: "",
    email: "",
    company: "",
    jobTitle: "",
    country: "",
    message: "",
  });
  const [verification, setVerification] = useState<HumanVerificationValue>({ token: "", answer: "" });
  const [verificationError, setVerificationError] = useState<string | null>(null);
  const [verificationReset, setVerificationReset] = useState(0);


  // Pre-select product based on URL params
  useEffect(() => {
    const productParam = searchParams.get("product");
    const planParam = searchParams.get("plan");
    const bundleParam = searchParams.get("bundle");
    const topicParam = searchParams.get("topic");
    const seatsParam = searchParams.get("seats");
    const domainParam = searchParams.get("domain");

    // Partner referral code: ?ref= wins, otherwise reuse a previously stored one.
    const refParam = searchParams.get("ref") || searchParams.get("referral");
    if (refParam) {
      const clean = refParam.trim().toLowerCase().slice(0, 40);
      setReferralCode(clean);
      try { window.localStorage.setItem("worldaml_referral_code", clean); } catch { /* noop */ }
    } else {
      try {
        const stored = window.localStorage.getItem("worldaml_referral_code");
        if (stored) setReferralCode((prev) => prev || stored);
      } catch { /* noop */ }
    }



    if (topicParam === "academy-team-quote") {
      // Procurement-friendly Academy team quote flow
      setSelectedProducts((prev) => (prev.includes("academy-team") ? prev : [...prev, "academy-team"]));
      const seats = Number(seatsParam) || 5;
      const domainLine = domainParam ? ` from ${domainParam}` : "";
      setFormData((prev) => ({
        ...prev,
        message: prev.message
          ? prev.message
          : `Requesting a WorldAML Academy team quote for ${Math.max(seats, 5)}+ seats${domainLine}.

Please send:
- Invoice / PO billing terms (NET-30)
- 20% bulk discount confirmation for 5+ seats
- Admin / L&D dashboard for seat assignment
- Consolidated VAT-compliant invoice
- Course catalogue & CPD certificate sample

Preferred start date and number of seats below.`,
      }));
      return;
    }

    if (productParam === "worldid") {
      setSelectedProducts(["worldid"]);

      // Add context to message if plan or bundle specified
      if (planParam) {
        setFormData(prev => ({
          ...prev,
          message: `Interested in WorldID ${planParam.charAt(0).toUpperCase() + planParam.slice(1)} plan.`
        }));
      } else if (bundleParam) {
        setFormData(prev => ({
          ...prev,
          message: `Interested in WorldID ${bundleParam.replace("-", " ")} bundle.`
        }));
      }
    }


    if (productParam === "worldaml-advisory" || productParam === "advisory") {
      setSelectedProducts((prev) => (prev.includes("worldaml-advisory") ? prev : [...prev, "worldaml-advisory"]));
      setFormData((prev) => ({
        ...prev,
        message: prev.message || "I'd like to learn more about WorldAML Advisory services (EWRA, AML policies, AMLCO reports, regulator questionnaires, internal audit and MLRO/VMLRO support).",
      }));
    }
  }, [searchParams]);

  const handleProductToggle = (productId: string) => {
    setSelectedProducts((prev) =>
      prev.includes(productId)
        ? prev.filter((id) => id !== productId)
        : [...prev, productId]
    );
  };

  const handleInputChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>
  ) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    // Basic validation
    if (!formData.firstName.trim() || !formData.lastName.trim()) {
      toast({
        title: "Missing Information",
        description: "Please enter your first and last name.",
        variant: "destructive",
      });
      return;
    }

    if (!formData.email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email)) {
      toast({
        title: "Invalid Email",
        description: "Please enter a valid email address.",
        variant: "destructive",
      });
      return;
    }

    if (!isWorkEmail(formData.email)) {
      toast({ title: "Company email required", description: WORK_EMAIL_ERROR, variant: "destructive" });
      return;
    }

    if (!formData.company.trim()) {
      toast({
        title: "Missing Information",
        description: "Please enter your company name.",
        variant: "destructive",
      });
      return;
    }

    if (selectedProducts.length === 0) {
      toast({
        title: "Select Products",
        description: "Please select at least one product you're interested in.",
        variant: "destructive",
      });
      return;
    }

    if (!termsAccepted) {
      setTermsError(
        "You must accept the Terms & Conditions and Privacy Policy before submitting your request.",
      );
      toast({
        title: "Acceptance Required",
        description:
          "Please accept the Terms & Conditions and Privacy Policy to submit your request.",
        variant: "destructive",
      });
      return;
    }
    setTermsError(null);
    if (!verification.answer.trim()) {
      setVerificationError("Please answer the security check before submitting.");
      return;
    }
    setVerificationError(null);


    setIsSubmitting(true);

    const consentTimestamp = new Date().toISOString();

    try {
      const response = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/submit-form`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "apikey": import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
          },
          body: JSON.stringify({
            website: honeypotValue(),
            challenge_token: verification.token,
            challenge_answer: verification.answer.trim(),
            form_type: "contact-sales",
            first_name: formData.firstName,
            last_name: formData.lastName,
            email: formData.email,
            company: formData.company,
            job_title: formData.jobTitle,
            country: formData.country,
            message: formData.message,
            products: selectedProducts,
            referral_code: referralCode.trim().toLowerCase() || null,

            metadata: {
              attribution: getWebAttribution(),
              terms_accepted: true,
              terms_accepted_at: consentTimestamp,
              marketing_consent: marketingConsent,
              marketing_consent_at: marketingConsent ? consentTimestamp : null,
              consent_timestamp: consentTimestamp,
              consent_text:
                "I accept the Terms & Conditions and the Privacy Policy." +
                (marketingConsent
                  ? " I'd like to receive marketing communications about WorldAML products, events and regulatory updates."
                  : ""),
            },
          }),
        }
      );

      if (!response.ok) {
        const errBody = await response.json().catch(() => null);
        const msg = errBody?.error || "Submission failed";
        setVerificationReset((n) => n + 1);
        toast({ title: "Submission Failed", description: msg, variant: "destructive" });
        return;
      }

      setVerificationReset((n) => n + 1);



      toast({
        title: "Request Submitted",
        description: "Thank you for your interest. Our team will contact you within 1-2 business days.",
      });

      setFormData({
        firstName: "",
        lastName: "",
        email: "",
        company: "",
        jobTitle: "",
        country: "",
        message: "",
      });
      setSelectedProducts([]);
      setReferralCode("");

      setTermsAccepted(false);
      setMarketingConsent(false);

    } catch (error) {
      toast({
        title: "Error",
        description: "Something went wrong. Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col">
      <SEO
        title="Request a Demo or Advisory"
        description="Request a demo of WorldAML — AML screening, KYC/KYB, transaction monitoring and identity verification. Tell us your requirements and our team will be in touch."
        canonical="/contact-sales"
        breadcrumbs={[
          { name: "Home", url: "/" },
          { name: "Request a Demo or Advisory", url: "/contact-sales" },
        ]}
      />
      <Header />
      <main className="flex-1">
        <section className="section-padding bg-background">
          <div className="container-enterprise">
            <div className="max-w-3xl mx-auto">
              <h1 className="text-display text-navy mb-4 text-center">
                Request a Demo or Advisory
              </h1>
              <p className="text-body-lg text-text-secondary text-center mb-12">
                Tell us about your requirements and our team will get back to you
                with a tailored demo or advisory conversation about the products and services that best fit your needs.
              </p>


              <form onSubmit={handleSubmit} className="space-y-8">
<HoneypotField />
                {/* Product Selection */}
                <div className="space-y-4">
                  <Label className="text-body font-semibold text-navy">
                    Products of Interest <span className="text-red-500">*</span>
                  </Label>
                  <p className="text-body-sm text-text-secondary -mt-2">
                    Select all products you'd like to learn more about
                  </p>
                  
                  <div className="grid sm:grid-cols-2 gap-4">
                    {products.map((product) => (
                      <label
                        key={product.id}
                        className={`relative flex items-start gap-3 p-4 rounded-lg border cursor-pointer transition-all ${
                          selectedProducts.includes(product.id)
                            ? "border-navy bg-navy/5"
                            : "border-divider hover:border-slate-muted"
                        }`}
                      >
                        <Checkbox
                          checked={selectedProducts.includes(product.id)}
                          onCheckedChange={() => handleProductToggle(product.id)}
                          className="mt-0.5"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold text-navy">
                              {product.name}
                            </span>
                            <span className="text-caption px-2 py-0.5 rounded-full bg-surface-subtle text-text-tertiary">
                              {product.category}
                            </span>
                          </div>
                          <p className="text-body-sm text-text-secondary mt-1">
                            {product.description}
                          </p>
                        </div>
                        {selectedProducts.includes(product.id) && (
                          <Check className="w-4 h-4 text-teal absolute top-4 right-4" />
                        )}
                      </label>
                    ))}
                  </div>
                </div>

                {/* Contact Information */}
                <div className="space-y-6">
                  <Label className="text-body font-semibold text-navy">
                    Contact Information
                  </Label>

                  <div className="grid sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="firstName">
                        First Name <span className="text-red-500">*</span>
                      </Label>
                      <Input
                        id="firstName"
                        name="firstName"
                        value={formData.firstName}
                        onChange={handleInputChange}
                        placeholder="John"
                        maxLength={100}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="lastName">
                        Last Name <span className="text-red-500">*</span>
                      </Label>
                      <Input
                        id="lastName"
                        name="lastName"
                        value={formData.lastName}
                        onChange={handleInputChange}
                        placeholder="Smith"
                        maxLength={100}
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="email">
                      Work Email <span className="text-red-500">*</span>
                    </Label>
                    <Input
                      id="email"
                      name="email"
                      type="email"
                      value={formData.email}
                      onChange={handleInputChange}
                      placeholder="john@company.com"
                      maxLength={255}
                    />
                  </div>

                  <div className="grid sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="company">
                        Company <span className="text-red-500">*</span>
                      </Label>
                      <Input
                        id="company"
                        name="company"
                        value={formData.company}
                        onChange={handleInputChange}
                        placeholder="Acme Corporation"
                        maxLength={200}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="jobTitle">Job Title</Label>
                      <Input
                        id="jobTitle"
                        name="jobTitle"
                        value={formData.jobTitle}
                        onChange={handleInputChange}
                        placeholder="Compliance Officer"
                        maxLength={100}
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="country">Country</Label>
                    <Input
                      id="country"
                      name="country"
                      value={formData.country}
                      onChange={handleInputChange}
                      placeholder="Cyprus"
                      autoComplete="country-name"
                      maxLength={100}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="referralCode">Partner referral code (Optional)</Label>
                    <Input
                      id="referralCode"
                      name="referralCode"
                      value={referralCode}
                      onChange={(e) => setReferralCode(e.target.value)}
                      placeholder="e.g. a1b2c3d4"
                      maxLength={40}
                      autoComplete="off"
                    />
                    <p className="text-caption text-text-tertiary">
                      Referred by a WorldAML partner? Enter their referral code so they are credited.
                    </p>
                  </div>


                  <div className="space-y-2">
                    <Label htmlFor="message">Message (Optional)</Label>
                    <Textarea
                      id="message"
                      name="message"
                      value={formData.message}
                      onChange={handleInputChange}
                      placeholder="Tell us about your compliance requirements or any specific questions..."
                      rows={4}
                      maxLength={1000}
                    />
                    <p className="text-caption text-text-tertiary">
                      {formData.message.length}/1000 characters
                    </p>
                  </div>

                  <div className="space-y-3 pt-2">
                    <label className="flex items-start gap-3 cursor-pointer">
                      <Checkbox
                        checked={termsAccepted}
                        onCheckedChange={(v) => {
                          setTermsAccepted(v === true);
                          if (v === true) setTermsError(null);
                        }}
                        aria-invalid={!!termsError}
                        className="mt-0.5"
                      />
                      <span className="text-body-sm text-text-secondary">
                        I accept the{" "}
                        <Link to="/terms" className="text-teal hover:underline" target="_blank">
                          Terms &amp; Conditions
                        </Link>{" "}
                        and the{" "}
                        <Link to="/privacy" className="text-teal hover:underline" target="_blank">
                          Privacy Policy
                        </Link>
                        . <span className="text-red-500">*</span>
                      </span>
                    </label>
                    {termsError && (
                      <p role="alert" className="text-body-sm text-destructive">
                        {termsError}
                      </p>
                    )}


                    <label className="flex items-start gap-3 cursor-pointer">
                      <Checkbox
                        checked={marketingConsent}
                        onCheckedChange={(v) => setMarketingConsent(v === true)}
                        className="mt-0.5"
                      />
                      <span className="text-body-sm text-text-secondary">
                        I'd like to receive marketing communications about WorldAML
                        products, events and regulatory updates. (Optional — you can
                        unsubscribe at any time.)
                      </span>
                    </label>
                  </div>
                </div>


                <HumanVerificationField
                  id="contact-sales-check"
                  value={verification}
                  onChange={(next) => {
                    setVerification(next);
                    if (next.answer.trim()) setVerificationError(null);
                  }}
                  error={verificationError}
                  resetKey={verificationReset}
                />

                <Button 
                  type="submit" 
                  className="w-full" 
                  size="lg"
                  disabled={isSubmitting}
                >
                  {isSubmitting ? (
                    "Submitting..."
                  ) : (
                    <>
                      Request a Demo or Advisory
                      <Send className="ml-2 h-4 w-4" />
                    </>
                  )}
                </Button>

                <p className="text-caption text-text-tertiary text-center">
                  By submitting this form, you agree to our{" "}
                  <Link to="/privacy" className="text-teal hover:underline">
                    Privacy Policy
                  </Link>
                  . We'll use your information to respond to your inquiry and 
                  may contact you about relevant products and services.
                </p>
              </form>

              {/* Additional Info */}
              <div className="mt-12 p-6 rounded-lg bg-surface-subtle border border-divider">
                <h3 className="text-body font-semibold text-navy mb-4">
                  What happens next?
                </h3>
                <ol className="space-y-3">
                  {[
                    "Our team reviews your requirements within 1 business day",
                    "A product specialist contacts you to discuss your needs",
                    "We provide tailored information, pricing, and demo options",
                    "You decide if WorldAML is right for your organisation",
                  ].map((step, index) => (
                    <li key={step} className="flex items-start gap-3">
                      <div className="flex-shrink-0 w-6 h-6 rounded-full bg-navy/10 flex items-center justify-center text-caption font-semibold text-navy">
                        {index + 1}
                      </div>
                      <span className="text-body-sm text-text-secondary pt-0.5">
                        {step}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
};

export default ContactSales;
