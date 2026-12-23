import type { categories } from "./types";
type Category = (typeof categories)[number];
export interface BankCategory {
  category: Category;
  /** How sure the bank or Plaid is. High values outrank the app's keyword rules. */
  confidence: number;
}
// Plaid personal finance category (detailed codes), mapped to SpendLens categories.
const plaidDetailed: Record<string, Category> = {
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
};
// Used when the detailed code is new or unmapped.
const plaidPrimary: Record<string, Category> = {
  FOOD_AND_DRINK: "Restaurants",
  TRANSPORTATION: "Public Transit",
  RENT_AND_UTILITIES: "Electricity",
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
export function fromPlaid(
  category:
    | { primary: string; detailed: string; confidence_level?: string | null }
    | null
    | undefined,
): BankCategory | undefined {
  if (!category) return undefined;
  const detailed = plaidDetailed[category.detailed];
  const mapped = detailed ?? plaidPrimary[category.primary];
  if (!mapped) return undefined;
  // A primary-only match is a coarse guess, so it never outranks keywords.
  const level = plaidConfidence[category.confidence_level ?? ""] ?? 0.75;
  return {
    category: mapped,
    confidence: detailed ? level : Math.min(level, 0.6),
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
  const text = label?.trim();
  if (!text) return undefined;
  const match = bankLabels.find(([pattern]) => pattern.test(text));
  // Bank labels are broad (for example "Food & Drink"), so they do not outrank keyword rules.
  return match ? { category: match[1], confidence: 0.75 } : undefined;
}
