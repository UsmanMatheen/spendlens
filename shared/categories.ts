import type { categories, typeSchema } from "./types";
import type { z } from "zod";
type Category = (typeof categories)[number];
type TxType = z.infer<typeof typeSchema>;

/**
 * What the bank or Plaid said about a transaction.
 * `label` is their raw code or text, kept on the transaction so the mapping can be audited
 * or changed later without re-syncing. `category` is that label mapped to SpendLens.
 */
export interface BankCategory {
  label: string;
  category?: Category;
  /** How sure the bank or Plaid is. 0.9 and up outranks the app's keywords. */
  confidence: number;
}

/**
 * Families of related categories. Inside one family a keyword match is more specific than a
 * bank category (Plaid says "TV and movies", the keyword knows Netflix is Streaming), so the
 * keyword refines it. Across families the confident bank category wins.
 */
const families: Record<string, readonly Category[]> = {
  food: [
    "Groceries",
    "Meat & Seafood",
    "Restaurants",
    "Fast Food",
    "Coffee",
    "Delivery",
    "Snacks",
    "Work Food",
  ],
  transport: [
    "Gas",
    "Parking",
    "Tolls",
    "Ride Share",
    "Public Transit",
    "Vehicle Maintenance",
    "Vehicle Insurance",
  ],
  home: [
    "Rent",
    "Electricity",
    "Gas Utility",
    "Water",
    "Internet",
    "Phone",
    "Home Supplies",
  ],
  entertainment: [
    "Movies",
    "Events",
    "Gaming",
    "Streaming",
    "Recreation",
    "Subscriptions",
  ],
  shopping: [
    "Amazon",
    "Clothing",
    "Electronics",
    "Personal Items",
    "Household",
  ],
  health: ["Gym", "Pharmacy", "Medical", "Dental", "Personal Care"],
};
export function sameFamily(a: string, b: string): boolean {
  return Object.values(families).some(
    (f) => f.includes(a as Category) && f.includes(b as Category),
  );
}

/**
 * Plaid personal finance categories, detailed code to SpendLens category. Covers PFCv2,
 * which SpendLens requests and which is a superset of PFCv1.
 * Every Plaid code is either here or in `plaidUnmapped`; a test checks this against
 * Plaid's published taxonomy so a new code is never silently ignored.
 */
export const plaidDetailed: Record<string, Category> = {
  FOOD_AND_DRINK_GROCERIES: "Groceries",
  FOOD_AND_DRINK_FAST_FOOD: "Fast Food",
  FOOD_AND_DRINK_RESTAURANT: "Restaurants",
  FOOD_AND_DRINK_COFFEE: "Coffee",
  FOOD_AND_DRINK_VENDING_MACHINES: "Snacks",
  FOOD_AND_DRINK_BEER_WINE_AND_LIQUOR: "Groceries",
  FOOD_AND_DRINK_OTHER_FOOD_AND_DRINK: "Restaurants",
  TRANSPORTATION_GAS: "Gas",
  TRANSPORTATION_PARKING: "Parking",
  TRANSPORTATION_TOLLS: "Tolls",
  TRANSPORTATION_TAXIS_AND_RIDE_SHARES: "Ride Share",
  TRANSPORTATION_PUBLIC_TRANSIT: "Public Transit",
  TRANSPORTATION_BIKES_AND_SCOOTERS: "Public Transit",
  GENERAL_SERVICES_AUTOMOTIVE: "Vehicle Maintenance",
  RENT_AND_UTILITIES_RENT: "Rent",
  LOAN_PAYMENTS_MORTGAGE_PAYMENT: "Rent",
  RENT_AND_UTILITIES_GAS_AND_ELECTRICITY: "Electricity",
  RENT_AND_UTILITIES_INTERNET_AND_CABLE: "Internet",
  RENT_AND_UTILITIES_TELEPHONE: "Phone",
  RENT_AND_UTILITIES_WATER: "Water",
  RENT_AND_UTILITIES_SEWAGE_AND_WASTE_MANAGEMENT: "Water",
  ENTERTAINMENT_TV_AND_MOVIES: "Movies",
  ENTERTAINMENT_MUSIC_AND_AUDIO: "Subscriptions",
  ENTERTAINMENT_VIDEO_GAMES: "Gaming",
  ENTERTAINMENT_SPORTING_EVENTS_AMUSEMENT_PARKS_AND_MUSEUMS: "Events",
  ENTERTAINMENT_CASINOS_AND_GAMBLING: "Recreation",
  ENTERTAINMENT_OTHER_ENTERTAINMENT: "Recreation",
  GENERAL_MERCHANDISE_CLOTHING_AND_ACCESSORIES: "Clothing",
  GENERAL_MERCHANDISE_ELECTRONICS: "Electronics",
  GENERAL_MERCHANDISE_ONLINE_MARKETPLACES: "Amazon",
  GENERAL_MERCHANDISE_GIFTS_AND_NOVELTIES: "Gifts",
  GENERAL_MERCHANDISE_SPORTING_GOODS: "Recreation",
  GENERAL_MERCHANDISE_CONVENIENCE_STORES: "Snacks",
  GENERAL_MERCHANDISE_SUPERSTORES: "Household",
  GENERAL_MERCHANDISE_DISCOUNT_STORES: "Household",
  GENERAL_MERCHANDISE_DEPARTMENT_STORES: "Personal Items",
  GENERAL_MERCHANDISE_BOOKSTORES_AND_NEWSSTANDS: "Personal Items",
  GENERAL_MERCHANDISE_OFFICE_SUPPLIES: "Personal Items",
  GENERAL_MERCHANDISE_PET_SUPPLIES: "Household",
  GENERAL_MERCHANDISE_TOBACCO_AND_VAPE: "Personal Items",
  GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE: "Personal Items",
  HOME_IMPROVEMENT_FURNITURE: "Home Supplies",
  HOME_IMPROVEMENT_HARDWARE: "Home Supplies",
  HOME_IMPROVEMENT_REPAIR_AND_MAINTENANCE: "Home Supplies",
  HOME_IMPROVEMENT_SECURITY: "Home Supplies",
  HOME_IMPROVEMENT_OTHER_HOME_IMPROVEMENT: "Home Supplies",
  MEDICAL_DENTAL_CARE: "Dental",
  MEDICAL_PHARMACIES_AND_SUPPLEMENTS: "Pharmacy",
  MEDICAL_PRIMARY_CARE: "Medical",
  MEDICAL_EYE_CARE: "Medical",
  MEDICAL_NURSING_CARE: "Medical",
  MEDICAL_VETERINARY_SERVICES: "Medical",
  MEDICAL_OTHER_MEDICAL: "Medical",
  PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS: "Gym",
  PERSONAL_CARE_HAIR_AND_BEAUTY: "Personal Care",
  PERSONAL_CARE_LAUNDRY_AND_DRY_CLEANING: "Personal Care",
  PERSONAL_CARE_OTHER_PERSONAL_CARE: "Personal Care",
  GENERAL_SERVICES_EDUCATION: "Education",
  GENERAL_SERVICES_INSURANCE: "Insurance",
  GENERAL_SERVICES_CHILDCARE: "Household",
  GENERAL_SERVICES_POSTAGE_AND_SHIPPING: "Household",
  GENERAL_SERVICES_STORAGE: "Household",
  GOVERNMENT_AND_NON_PROFIT_DONATIONS: "Charity",
  TRAVEL_FLIGHTS: "Travel",
  TRAVEL_LODGING: "Travel",
  TRAVEL_RENTAL_CARS: "Travel",
  TRAVEL_OTHER_TRAVEL: "Travel",
  BANK_FEES_ATM_FEES: "Fees & Interest",
  BANK_FEES_FOREIGN_TRANSACTION_FEES: "Fees & Interest",
  BANK_FEES_INSUFFICIENT_FUNDS: "Fees & Interest",
  BANK_FEES_INTEREST_CHARGE: "Fees & Interest",
  BANK_FEES_OVERDRAFT_FEES: "Fees & Interest",
  BANK_FEES_OTHER_BANK_FEES: "Fees & Interest",
  BANK_FEES_LATE_FEES: "Fees & Interest",
  BANK_FEES_CASH_ADVANCE: "Fees & Interest",
};
/**
 * Plaid codes with no SpendLens spending category, on purpose. Income, transfers and card
 * payments are not spending: `plaidType` sets their type, and the type sets their category
 * (Income or Transfers, see `typeCategory` in ledger.ts) and how they count. The rest are too
 * broad to guess, so they go to review instead of a wrong category.
 */
export const plaidUnmapped = new Set([
  "INCOME_DIVIDENDS",
  "INCOME_INTEREST_EARNED",
  "INCOME_RETIREMENT_PENSION",
  "INCOME_TAX_REFUND",
  "INCOME_UNEMPLOYMENT",
  "INCOME_WAGES",
  "INCOME_OTHER_INCOME",
  "INCOME_CHILD_SUPPORT",
  "INCOME_CONTRACTOR",
  "INCOME_GIG_ECONOMY",
  "INCOME_LONG_TERM_DISABILITY",
  "INCOME_MILITARY",
  "INCOME_RENTAL",
  "INCOME_SALARY",
  "INCOME_OTHER",
  "LOAN_DISBURSEMENTS_AUTO",
  "LOAN_DISBURSEMENTS_CASH_ADVANCES",
  "LOAN_DISBURSEMENTS_EWA",
  "LOAN_DISBURSEMENTS_MORTGAGE",
  "LOAN_DISBURSEMENTS_PERSONAL",
  "LOAN_DISBURSEMENTS_STUDENT",
  "LOAN_DISBURSEMENTS_OTHER_DISBURSEMENT",
  "LOAN_PAYMENTS_BNPL",
  "LOAN_PAYMENTS_CASH_ADVANCES",
  "LOAN_PAYMENTS_EWA",
  "TRANSFER_IN_TRANSFER_IN_FROM_APPS",
  "TRANSFER_IN_WIRE",
  "TRANSFER_OUT_CRYPTO",
  "TRANSFER_OUT_TRANSFER_OUT_FROM_APPS",
  "TRANSFER_OUT_WIRE",
  "OTHER_OTHER",
  "TRANSFER_IN_CASH_ADVANCES_AND_LOANS",
  "TRANSFER_IN_DEPOSIT",
  "TRANSFER_IN_INVESTMENT_AND_RETIREMENT_FUNDS",
  "TRANSFER_IN_SAVINGS",
  "TRANSFER_IN_ACCOUNT_TRANSFER",
  "TRANSFER_IN_OTHER_TRANSFER_IN",
  "TRANSFER_OUT_INVESTMENT_AND_RETIREMENT_FUNDS",
  "TRANSFER_OUT_SAVINGS",
  "TRANSFER_OUT_WITHDRAWAL",
  "TRANSFER_OUT_ACCOUNT_TRANSFER",
  "TRANSFER_OUT_OTHER_TRANSFER_OUT",
  "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT",
  "LOAN_PAYMENTS_CAR_PAYMENT",
  "LOAN_PAYMENTS_PERSONAL_LOAN_PAYMENT",
  "LOAN_PAYMENTS_STUDENT_LOAN_PAYMENT",
  "LOAN_PAYMENTS_OTHER_PAYMENT",
  "GENERAL_SERVICES_ACCOUNTING_AND_FINANCIAL_PLANNING",
  "GENERAL_SERVICES_CONSULTING_AND_LEGAL",
  "GENERAL_SERVICES_OTHER_GENERAL_SERVICES",
  "GOVERNMENT_AND_NON_PROFIT_GOVERNMENT_DEPARTMENTS_AND_AGENCIES",
  "GOVERNMENT_AND_NON_PROFIT_TAX_PAYMENT",
  "GOVERNMENT_AND_NON_PROFIT_OTHER_GOVERNMENT_AND_NON_PROFIT",
  "TRANSPORTATION_OTHER_TRANSPORTATION",
  "RENT_AND_UTILITIES_OTHER_UTILITIES",
]);
// Only for a code Plaid adds after this table was written. Ambiguous families
// (transportation, rent and utilities) are left out so they go to review.
const plaidPrimary: Record<string, Category> = {
  FOOD_AND_DRINK: "Restaurants",
  ENTERTAINMENT: "Recreation",
  GENERAL_MERCHANDISE: "Personal Items",
  HOME_IMPROVEMENT: "Home Supplies",
  MEDICAL: "Medical",
  PERSONAL_CARE: "Personal Care",
  TRAVEL: "Travel",
  BANK_FEES: "Fees & Interest",
};
const plaidConfidence: Record<string, number> = {
  VERY_HIGH: 0.95,
  HIGH: 0.9,
  MEDIUM: 0.75,
  LOW: 0.5,
};
// Transfers between your own accounts, and loan money coming in. "Other", wire and app
// transfers and cash withdrawals are left to the description: they may be money paid to someone else.
const ownTransfers = new Set([
  "TRANSFER_OUT_CRYPTO",
  "TRANSFER_IN_ACCOUNT_TRANSFER",
  "TRANSFER_OUT_ACCOUNT_TRANSFER",
  "TRANSFER_IN_SAVINGS",
  "TRANSFER_OUT_SAVINGS",
  "TRANSFER_IN_INVESTMENT_AND_RETIREMENT_FUNDS",
  "TRANSFER_OUT_INVESTMENT_AND_RETIREMENT_FUNDS",
  "TRANSFER_IN_CASH_ADVANCES_AND_LOANS",
]);
type PlaidCategory =
  | { primary: string; detailed: string; confidence_level?: string | null }
  | null
  | undefined;

/** The transaction type Plaid's category implies, or undefined to let the description decide. */
export function plaidType(category: PlaidCategory): TxType | undefined {
  if (!category) return undefined;
  const { primary, detailed } = category;
  if (detailed === "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT")
    return "credit_card_payment";
  if (ownTransfers.has(detailed) || primary === "LOAN_DISBURSEMENTS")
    return "internal_transfer";
  if (primary === "INCOME") return "income";
  if (detailed === "BANK_FEES_INTEREST_CHARGE") return "interest";
  if (primary === "BANK_FEES") return "fee";
  return undefined;
}

export function fromPlaid(category: PlaidCategory): BankCategory | undefined {
  if (!category) return undefined;
  const level = plaidConfidence[category.confidence_level ?? ""] ?? 0.75;
  const detailed = plaidDetailed[category.detailed];
  if (detailed)
    return { label: category.detailed, category: detailed, confidence: level };
  const primary = plaidUnmapped.has(category.detailed)
    ? undefined
    : plaidPrimary[category.primary];
  // A primary-only match is a coarse guess, so it never outranks keywords and goes to review.
  return {
    label: category.detailed,
    category: primary,
    confidence: primary ? Math.min(level, 0.6) : level,
  };
}

// Category labels common in bank and card CSV exports.
const bankLabels: [RegExp, Category][] = [
  [/grocer|supermarket/i, "Groceries"],
  [/fast food/i, "Fast Food"],
  [/coffee/i, "Coffee"],
  [/restaurant|food|dining|drink/i, "Restaurants"],
  [/gas|fuel/i, "Gas"],
  [/parking/i, "Parking"],
  [/toll/i, "Tolls"],
  [/rideshare|ride share|taxi/i, "Ride Share"],
  [/transit|transportation/i, "Public Transit"],
  [/auto|automotive/i, "Vehicle Maintenance"],
  [/rent|mortgage/i, "Rent"],
  [/utilit|electric/i, "Electricity"],
  [/internet|cable/i, "Internet"],
  [/phone|mobile|wireless/i, "Phone"],
  [/home|furniture|hardware/i, "Home Supplies"],
  [/movie|cinema/i, "Movies"],
  [/entertainment|recreation/i, "Recreation"],
  [/streaming/i, "Streaming"],
  [/subscription/i, "Subscriptions"],
  [/clothing|apparel/i, "Clothing"],
  [/electronic/i, "Electronics"],
  [/shopping|merchandise/i, "Personal Items"],
  [/gym|fitness/i, "Gym"],
  [/pharmac|drugstore/i, "Pharmacy"],
  [/dental/i, "Dental"],
  [/health|medical|doctor/i, "Medical"],
  [/personal care|beauty|salon/i, "Personal Care"],
  [/travel|airline|hotel|lodging/i, "Travel"],
  [/insurance/i, "Insurance"],
  [/education|tuition/i, "Education"],
  [/fee|interest/i, "Fees & Interest"],
  [/gift/i, "Gifts"],
  [/charit|donation/i, "Charity"],
];
export function fromBankLabel(
  label: string | undefined,
): BankCategory | undefined {
  const text = label?.trim().slice(0, 100);
  if (!text) return undefined;
  const match = bankLabels.find(([pattern]) => pattern.test(text));
  // Bank labels are broad (for example "Food & Drink"), so they do not outrank keyword rules.
  return { label: text, category: match?.[1], confidence: 0.75 };
}
