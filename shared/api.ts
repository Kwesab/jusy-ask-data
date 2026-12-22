/**
 * Shared types for Data Vendor Platform
 * Types used by both client and server
 */

// User types
export interface User {
  id: string;
  phone: string;
  firstName: string;
  lastName: string;
  role: "customer" | "admin";
  tier?: "regular" | "vip" | "premium";
  walletBalance: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface LoginRequest {
  phone: string;
  password: string;
}

export interface LoginResponse {
  user: User;
  token: string;
}

// Data package types
export type NetworkProvider = "mtn" | "telecel" | "at";

export interface DataPackage {
  id: string;
  name: string;
  size: string;
  network: NetworkProvider;
  basePrice: number;
  tierPrices: Record<string, number>;
  isActive: boolean;
  createdAt: string;
}

// Order types
export interface Order {
  id: string;
  userId: string;
  packageId: string;
  phoneNumber: string;
  network: NetworkProvider;
  packageName: string;
  packageSize: string;
  amount: number;
  status: "pending" | "completed" | "failed" | "rejected";
  isRefunded: boolean;
  createdAt: string;
  completedAt?: string;
}

// Wallet types
export interface TopUpRequest {
  amount: number;
  transactionId: string;
  proofImageUrl: string;
}

export interface WalletTransaction {
  id: string;
  userId: string;
  type: "credit" | "debit";
  amount: number;
  description: string;
  orderId?: string;
  createdAt: string;
}

// Paystack types
export interface PaystackInitializeRequest {
  amount: number; // Amount in GHS
  email: string;
  callbackUrl?: string;
}

export interface PaystackInitializeResponse {
  authorizationUrl: string;
  accessCode: string;
  reference: string;
}

export interface PaystackVerifyResponse {
  status: "success" | "failed" | "pending";
  reference: string;
  amount: number; // Amount in GHS
  paidAt: string | null;
  gatewayResponse: string;
}

// AFA types
export interface AFABundle {
  id: string;
  name: string;
  minutes: number;
  price: number;
  isActive: boolean;
  isVisible: boolean;
  createdAt: string;
}

export interface AFAOrder {
  id: string;
  userId: string;
  bundleId: string;
  phoneNumber: string;
  bundleName: string;
  minutes: number;
  amount: number;
  status: "pending" | "completed" | "failed";
  createdAt: string;
}

// Analytics types
export interface CustomerAnalytics {
  ordersPlaced: number;
  totalSpent: number;
  averageOrderValue: number;
  favoriteNetwork: NetworkProvider;
  monthlySpending: Array<{ month: string; amount: number }>;
}

export interface AdminAnalytics {
  totalRevenue: number;
  totalOrders: number;
  activeCustomers: number;
  ordersByNetwork: Record<NetworkProvider, number>;
  revenueByMonth: Array<{ month: string; revenue: number }>;
  topCustomers: Array<{ userId: string; name: string; totalSpent: number }>;
}

// Settings types
export interface PlatformSettings {
  siteName: string;
  adminMoMoNumber: string;
  smsApiKey: string;
  smsBalance: number;
}

// API Response types
export interface ApiResponse<T = any> {
  success: boolean;
  data?: T;
  message?: string;
  error?: string;
}

// Demo response (keeping for compatibility)
// ── Developer API types ───────────────────────────────────────────────────────

export type DeveloperNetwork = "mtn" | "telecel" | "at-ishare" | "at-bigtime";

export interface DeveloperApiKey {
  id: string;
  name: string;
  key_prefix: string;          // e.g. "btk_a1b2c3d4" — safe to display
  owner_email: string | null;
  owner_name: string | null;
  allowed_networks: DeveloperNetwork[];
  daily_limit: number;
  monthly_limit: number;
  requests_today: number;
  requests_month: number;
  last_used_at: string | null;
  notes: string | null;
  is_active: boolean;
  created_at: string;
  revoked_at: string | null;
}

/** Returned only once at creation time — never stored in plain text */
export interface DeveloperApiKeyCreated extends DeveloperApiKey {
  apiKey: string;
  message: string;
}

export interface CreateApiKeyRequest {
  name: string;
  ownerEmail?: string;
  ownerName?: string;
  allowedNetworks?: DeveloperNetwork[];
  dailyLimit?: number;
  monthlyLimit?: number;
  notes?: string;
}

export interface DevApiPackage {
  id: string;
  name: string;
  size: string;
  network: DeveloperNetwork;
  price: number;
  expiryDays: number | null;
  hasExpiry: boolean;
  isAvailable: boolean;
}

export interface DevApiOrder {
  id: string;
  reference: string;
  phoneNumber: string;
  network: DeveloperNetwork;
  packageName: string;
  packageSize: string;
  amount: number;
  status: "pending" | "processing" | "completed" | "failed" | "rejected";
  createdAt: string;
  completedAt: string | null;
}

// ── Certificate application types (Business & Birth certificate intake) ──────

export type CertificateApplicationType = "business" | "birth";

export type CertificateApplicationStatus =
  | "pending"
  | "processing"
  | "ready"
  | "completed"
  | "rejected";

/** Fields collected by the Business Certificate Registration form. */
export interface BusinessCertificateFormData {
  businessName1: string;
  businessName2?: string;
  businessName3?: string;
  natureOfBusiness: string;
  bizHouseNo?: string;
  bizStreet?: string;
  bizArea?: string;
  bizCity: string;
  bizRegion: string;
  bizNearestLandmark?: string;
  bizDigitalAddress?: string;
  firstName: string;
  surname: string;
  dateOfBirth: string;
  occupation?: string;
  nationality?: string;
  gender?: string;
  maritalStatus?: string;
  resHouseNo?: string;
  resStreet?: string;
  resArea?: string;
  resCity: string;
  resDistrict?: string;
  resRegion: string;
  resNearestLandmark?: string;
  resDigitalAddress?: string;
  postalBox?: string;
  postalCity?: string;
  postalRegion?: string;
  phone: string;
  tin?: string;
  email?: string;
  ghanaCard: string;
}

/** Fields collected by the Birth Certificate form. */
export interface BirthCertificateFormData {
  fullName: string;
  sex: string;
  dateOfBirth: string;
  hospitalBorn: string;
  motherName: string;
  fatherName: string;
  fatherOccupation?: string;
  informant: string;
  ghanaCardNumber: string;
}

/** Ghana Card photo / signature images as compressed data URLs. */
export interface CertificateAttachments {
  ghanaCardPhoto?: string | null;
  /** Back of the Ghana Card. */
  ghanaCardBackPhoto?: string | null;
  signature?: string | null;
}

export interface CreateCertificateApplicationRequest {
  type: CertificateApplicationType;
  formData: BusinessCertificateFormData | BirthCertificateFormData;
  attachments?: CertificateAttachments;
  submittedFor?: "self" | "other";
}

/** Who submitted the application (the account holder — the office contact). */
export interface DocumentSubmittedBy {
  name: string | null;
  phone: string | null;
}

/** Row returned by the API (attachments are excluded from list responses). */
export interface CertificateApplicationSummary {
  id: string;
  reference: string;
  userId: string | null;
  type: CertificateApplicationType;
  applicantName: string;
  contactPhone: string | null;
  contactEmail: string | null;
  ghanaCard: string | null;
  formData: Record<string, any>;
  hasAttachments: boolean;
  status: CertificateApplicationStatus;
  adminNote: string | null;
  amountCharged?: number | null;
  submittedFor?: "self" | "other";
  submittedBy?: DocumentSubmittedBy | null;
  createdAt: string;
  updatedAt: string;
  reviewedAt: string | null;
  reviewedBy?: string | null;
  /** Admin list only — applicant account details. */
  applicantPhone?: string | null;
}

export interface CertificateApplicationDetail extends CertificateApplicationSummary {
  attachments: CertificateAttachments;
}

export interface UpdateCertificateApplicationRequest {
  status: CertificateApplicationStatus;
  adminNote?: string;
}

export interface CertificateApplicationCounts {
  all: number;
  pending: number;
  processing: number;
  ready: number;
  completed: number;
  rejected: number;
}

// ── Passport application types (passport intake) ────────────────────────────

export type PassportApplicationStatus =
  | "pending"
  | "processing"
  | "ready"
  | "completed"
  | "rejected";

/** Fields collected by the Passport application form. */
export interface PassportFormData {
  surname: string;
  firstName: string;
  middleName?: string;
  gender: string;
  dateOfBirth: string;
  birthTown: string;
  nationality: string;
  height?: string;
  maritalStatus?: string;
  profession: string;
  residenceCity: string;
  suburb?: string;
  streetName?: string;
  houseNo?: string;
  postalBox?: string;
  phone: string;
  email?: string;
  schoolName: string;
  yearAttended: string;
  yearCompleted: string;
  schoolTown: string;
  fatherName: string;
  fatherHometown?: string;
  fatherStatus: string;
  fatherPhone?: string;
  motherName: string;
  motherHometown?: string;
  motherStatus: string;
  motherPhone?: string;
  grandName?: string;
  grandHometown?: string;
  grandStatus?: string;
  grandPhone?: string;
  guarantor1Name: string;
  guarantor1Occupation?: string;
  guarantor1Phone: string;
  guarantor2Name: string;
  guarantor2Occupation?: string;
  guarantor2Phone: string;
}

/** Ghana Card + birth certificate + profession proof, as data URLs. */
export interface PassportAttachments {
  ghanaCardPhoto?: string | null;
  /** Back of the Ghana Card. */
  ghanaCardBackPhoto?: string | null;
  birthCertificatePhoto?: string | null;
  professionProofPhoto?: string | null;
}

export interface CreatePassportApplicationRequest {
  formData: PassportFormData;
  attachments?: PassportAttachments;
  submittedFor?: "self" | "other";
}

/** Row returned by the API (attachments are excluded from list responses). */
export interface PassportApplicationSummary {
  id: string;
  reference: string;
  userId: string | null;
  applicantName: string;
  contactPhone: string | null;
  contactEmail: string | null;
  ghanaCard: string | null;
  formData: Record<string, any>;
  hasAttachments: boolean;
  status: PassportApplicationStatus;
  adminNote: string | null;
  amountCharged?: number | null;
  submittedFor?: "self" | "other";
  submittedBy?: DocumentSubmittedBy | null;
  createdAt: string;
  updatedAt: string;
  reviewedAt: string | null;
  reviewedBy?: string | null;
  /** Admin list only — applicant account details. */
  applicantPhone?: string | null;
}

export interface PassportApplicationDetail extends PassportApplicationSummary {
  attachments: PassportAttachments;
}

export interface UpdatePassportApplicationRequest {
  status: PassportApplicationStatus;
  adminNote?: string;
}

export interface PassportApplicationCounts {
  all: number;
  pending: number;
  processing: number;
  ready: number;
  completed: number;
  rejected: number;
}

export interface PlaceOrderRequest {
  packageId: string;
  phoneNumber: string;
  userId: string;
}

export interface PlaceOrderResponse {
  orderId: string;
  reference: string;
  status: "pending";
  amount: number;
  network: string;
  packageName: string;
  packageSize: string;
  phoneNumber: string;
  message: string;
}

/** POST /api/mtn-check: can each MTN number get normal data bundles? */
export interface MtnCheckResult {
  phone: string;
  /** true: verified for normal bundles. false: not verified. null: no answer for this number. */
  verified: boolean | null;
}

export interface MtnCheckResponse {
  success: true;
  data: MtnCheckResult[];
}

/** A card the admin added to the store home page. */
export interface StoreCard {
  id: string;
  title: string;
  description: string;
  ctaLabel: string;
  /** A site page ("/store/afa") or a full http(s) link. */
  ctaHref: string;
  /** Shows the "No account needed" badge. */
  noAccount: boolean;
  isVisible: boolean;
  sortOrder: number;
  /** API path of the image, for getApiUrl(); null when the card has none. */
  imagePath: string | null;
}
