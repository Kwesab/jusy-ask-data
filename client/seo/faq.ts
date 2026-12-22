export interface FaqItem {
  question: string;
  answer: string;
}

/** Shared FAQ content — used on the landing page and FAQ structured data. */
export const LANDING_FAQ: FaqItem[] = [
  {
    question: "How fast is data delivery?",
    answer:
      "Data is not delivered instantly. It can take a while depending on the network, and first-time buyers should expect to wait longer. The website is open 24/7, and you can check your order status at any time.",
  },
  {
    question: "Which networks do you support in Ghana?",
    answer:
      "We support MTN, Telecel, and AirtelTigo networks nationwide in Ghana. Purchase bundles for any of these networks from a single dashboard.",
  },
  {
    question: "Do I get a receipt for my data purchase?",
    answer:
      "Yes. Receipts are automatically generated and saved in your account for every purchase. View and download them anytime from your order history.",
  },
  {
    question: "What payment methods do you accept?",
    answer:
      "We accept Mobile Money payments (MTN MoMo, Telecel Cash, AirtelTigo Money) processed securely through our encrypted payment gateway.",
  },
  {
    question: "Can resellers and businesses use JEHUCAL E-Business Centre?",
    answer:
      "Yes. Resellers and teams use our dashboard to manage multiple numbers with agent pricing, commissions, and centralized account management.",
  },
  {
    question: "What if my data bundle doesn't arrive?",
    answer:
      "Check your order status in the dashboard. If the order shows completed but you haven't received the bundle, contact our 24/7 support with your order number for investigation or a full refund.",
  },
];
