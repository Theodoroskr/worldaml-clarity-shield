CREATE POLICY "Admins read certificate payments"
ON public.academy_certificate_payments
FOR SELECT
TO authenticated
USING (public.has_role((SELECT auth.uid()), 'admin'::public.app_role));