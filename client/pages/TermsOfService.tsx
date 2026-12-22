import Layout from "@/components/Layout";

export default function TermsOfService() {
  return (
    <Layout>
      <section className="bg-white py-12 sm:py-16">
        <div className="container mx-auto px-4 sm:px-6 max-w-3xl">
          <h1 className="text-3xl sm:text-4xl font-bold mb-4">
            Terms of Service
          </h1>
          <p className="text-sm text-neutral-500 mb-8">
            Last updated: 24 February 2026
          </p>

          <p className="text-neutral-700 mb-6">
            These Terms of Service (&quot;Terms&quot;) govern your access to and use of{" "}
            <span className="font-semibold">JEHUCAL E-Business Centre</span> (the &quot;Service&quot;).
            By creating an account or using the Service, you agree to be bound by these Terms.
          </p>

          <div className="space-y-6">
            <section>
              <h2 className="text-xl font-semibold mb-2">
                1. About Our Service
              </h2>
              <p className="text-neutral-700">
                JEHUCAL E-Business Centre is a platform that allows you to purchase mobile data and airtime
                bundles, manage orders and receipts, and (where applicable) earn commissions through
                a referral and reseller system. The Service is intended for users located in Ghana
                and supports selected mobile networks such as MTN, Telecel, and AirtelTigo.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold mb-2">
                2. Eligibility &amp; Account Registration
              </h2>
              <p className="text-neutral-700 mb-3">
                To use the Service, you must:
              </p>
              <ul className="list-disc list-inside space-y-2 text-neutral-700">
                <li>Be at least 18 years old or the age of majority in your jurisdiction.</li>
                <li>Provide accurate and complete information during registration.</li>
                <li>Keep your login details (phone number, password, PIN) confidential.</li>
              </ul>
              <p className="text-neutral-700 mt-3">
                You are responsible for all activities that occur under your account. If you believe
                your account has been compromised, you must notify us immediately through our
                support channels.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold mb-2">
                3. Use of the Service
              </h2>
              <p className="text-neutral-700 mb-3">
                You agree to use JEHUCAL E-Business Centre only for lawful purposes and in accordance with
                these Terms. You agree not to:
              </p>
              <ul className="list-disc list-inside space-y-2 text-neutral-700">
                <li>Use the Service for any fraudulent, misleading, or illegal activity.</li>
                <li>Interfere with or disrupt the security, integrity, or performance of the Service.</li>
                <li>Attempt to access another user&apos;s account without permission.</li>
                <li>Use automated tools (bots, scripts) to abuse or overload the platform.</li>
              </ul>
            </section>

            <section>
              <h2 className="text-xl font-semibold mb-2">
                4. Payments, Orders &amp; Delivery
              </h2>
              <ul className="list-disc list-inside space-y-2 text-neutral-700">
                <li>
                  <span className="font-semibold">Payment Methods:</span> Payments are processed
                  securely via supported payment channels (such as Mobile Money and Paystack).
                </li>
                <li>
                  <span className="font-semibold">Order Confirmation:</span> An order is considered
                  successful only after payment has been confirmed and the bundle has been
                  processed.
                </li>
                <li>
                  <span className="font-semibold">Delivery Time:</span> We aim to deliver bundles
                  within the time frames stated in the app, but actual delivery may vary depending
                  on network conditions and third-party providers.
                </li>
                <li>
                  <span className="font-semibold">Receipts &amp; Records:</span> You can view your
                  order history and receipts in your dashboard for your own record keeping.
                </li>
              </ul>
            </section>

            <section>
              <h2 className="text-xl font-semibold mb-2">
                5. Refunds &amp; Disputes
              </h2>
              <p className="text-neutral-700 mb-3">
                If a payment is deducted but the bundle is not delivered:
              </p>
              <ul className="list-disc list-inside space-y-2 text-neutral-700">
                <li>First check your order status in the app.</li>
                <li>
                  If the order remains incomplete or fails, any valid deductions will be refunded
                  to your payment account after verification, typically within 24 to 48 hours.
                </li>
                <li>
                  You must provide accurate order details (phone number, network, amounts) to help
                  us investigate.
                </li>
              </ul>
              <p className="text-neutral-700 mt-3">
                Refund approvals are subject to verification with our payment and network partners.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold mb-2">
                6. Referral &amp; Commission Programme
              </h2>
              <p className="text-neutral-700 mb-3">
                If you participate in the referral or reseller programme:
              </p>
              <ul className="list-disc list-inside space-y-2 text-neutral-700">
                <li>Commissions are earned based on completed and eligible transactions only.</li>
                <li>We may adjust commission rates or programme rules at any time.</li>
                <li>
                  We reserve the right to withhold or reverse commissions obtained through fraud,
                  misuse, or violation of these Terms.
                </li>
              </ul>
            </section>

            <section>
              <h2 className="text-xl font-semibold mb-2">
                7. Virtual Wallet &amp; Withdrawals
              </h2>
              <p className="text-neutral-700 mb-3">
                Your in-app wallet shows your available balance from commissions and deposits:
              </p>
              <ul className="list-disc list-inside space-y-2 text-neutral-700">
                <li>Withdrawals may be subject to minimum amounts and processing timelines.</li>
                <li>
                  You are responsible for ensuring that the withdrawal details (e.g. MoMo number)
                  you provide are accurate.
                </li>
                <li>
                  We may temporarily hold withdrawals for security checks, compliance reviews, or
                  suspected fraudulent activity.
                </li>
              </ul>
            </section>

            <section>
              <h2 className="text-xl font-semibold mb-2">
                8. Third-Party Services
              </h2>
              <p className="text-neutral-700">
                Our Service relies on third-party providers such as payment processors (including
                Paystack) and mobile network operators. While we work with reputable partners, we
                do not control their systems and are not responsible for outages, delays, or errors
                caused by these third parties. However, we will make reasonable efforts to support
                you in resolving such issues.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold mb-2">
                9. Data Protection &amp; Privacy
              </h2>
              <p className="text-neutral-700">
                We handle your personal data in accordance with our{" "}
                <a href="/privacy-policy" className="text-blue-600 hover:underline">
                  Privacy Policy
                </a>
                . By using the Service, you also agree to the terms of our Privacy Policy.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold mb-2">
                10. Suspension &amp; Termination
              </h2>
              <p className="text-neutral-700 mb-3">
                We may suspend or terminate your access to the Service, with or without notice, if:
              </p>
              <ul className="list-disc list-inside space-y-2 text-neutral-700">
                <li>You breach these Terms or any applicable law.</li>
                <li>We detect suspicious, fraudulent, or abusive activity on your account.</li>
                <li>We are required to do so by our payment or regulatory partners.</li>
              </ul>
              <p className="text-neutral-700 mt-3">
                Where appropriate, we will attempt to resolve issues with you before taking such
                action, but we are not obligated to do so in cases of serious or repeated breaches.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold mb-2">
                11. Limitation of Liability
              </h2>
              <p className="text-neutral-700">
                To the maximum extent permitted by law, JEHUCAL E-Business Centre and its operators will
                not be liable for any indirect, incidental, special, or consequential damages
                arising out of or in connection with your use of the Service, including loss of
                profits, data, or business opportunities. Our total liability for any claim related
                to the Service will be limited to the amount you paid for the specific transaction
                giving rise to the claim.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold mb-2">
                12. Changes to These Terms
              </h2>
              <p className="text-neutral-700">
                We may update these Terms from time to time. When we make material changes, we will
                update the &quot;Last updated&quot; date at the top of this page. Your continued
                use of the Service after changes take effect constitutes your acceptance of the
                updated Terms.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold mb-2">
                13. Contact Us
              </h2>
              <p className="text-neutral-700">
                If you have any questions about these Terms or the Service, please contact us using
                the details provided on our website or through the support options in your Billion
                Tech Nest dashboard.
              </p>
            </section>
          </div>
        </div>
      </section>
    </Layout>
  );
}

