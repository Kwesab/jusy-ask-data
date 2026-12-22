/**
 * Client-side utility functions for phone number network detection
 */
import { phoneNumberProblem } from "@shared/phone";

/**
 * Detect network from Ghana phone number prefix
 * @param phoneNumber - Phone number (can be 0XXXXXXXXX or 233XXXXXXXXX format)
 * @returns Network identifier: 'mtn', 'telecel', 'at', or null if unknown
 */
export function detectNetworkFromPhone(phoneNumber: string): 'mtn' | 'telecel' | 'at' | null {
  if (!phoneNumber || typeof phoneNumber !== 'string') {
    return null;
  }

  // Remove all non-digit characters
  let cleaned = phoneNumber.replace(/\D/g, '');

  // Handle empty or too short numbers
  if (!cleaned || cleaned.length < 3) {
    return null;
  }

  // Remove country code if present (233)
  if (cleaned.startsWith('233') && cleaned.length >= 6) {
    cleaned = '0' + cleaned.substring(3);
  }

  // Ensure it starts with 0
  if (!cleaned.startsWith('0')) {
    cleaned = '0' + cleaned;
  }

  // Extract first 3 digits
  const prefix = cleaned.substring(0, 3);

  // MTN prefixes: 024, 025, 053, 054, 055, 059, 023 (053 introduced 2023)
  if (['024', '025', '053', '054', '055', '059', '023'].includes(prefix)) {
    return 'mtn';
  }

  // Telecel prefixes: 020, 050
  if (['020', '050'].includes(prefix)) {
    return 'telecel';
  }

  // AirtelTigo prefixes: 026, 056, 027, 057
  if (['026', '056', '027', '057'].includes(prefix)) {
    return 'at';
  }

  return null;
}

/**
 * Validate if phone number matches the package network
 * @param phoneNumber - Recipient phone number
 * @param packageNetwork - Network of the data package
 * @returns Object with isValid boolean and error message if invalid
 */
export function validatePhoneNetworkMatch(
  phoneNumber: string,
  packageNetwork: string
): { isValid: boolean; error?: string } {
  // Same rule as the server (shared/phone.ts): a full 10-digit number.
  const problem = phoneNumberProblem(phoneNumber);
  if (problem) return { isValid: false, error: problem };
  const detectedNetwork = detectNetworkFromPhone(phoneNumber);

  if (!detectedNetwork) {
    return {
      isValid: false,
      error: "That number doesn't belong to MTN, Telecel or AirtelTigo. Check it and try again.",
    };
  }

  // Normalize package network for comparison
  const normalizedPackageNetwork = packageNetwork.toLowerCase();

  // Map package networks to detected networks
  const networkMap: Record<string, string[]> = {
    mtn: ['mtn'],
    'mtn-express': ['mtn'],
    telecel: ['telecel'],
    'at-ishare': ['at'],
    'at-bigtime': ['at'],
    at: ['at'],
  };

  const validNetworks = networkMap[normalizedPackageNetwork] || [];

  if (!validNetworks.includes(detectedNetwork)) {
    const detectedNetworkName = 
      detectedNetwork === 'mtn' ? 'MTN' :
      detectedNetwork === 'telecel' ? 'Telecel' :
      'AirtelTigo';
    
    const packageNetworkName = 
      normalizedPackageNetwork.startsWith('mtn') ? 'MTN' :
      normalizedPackageNetwork === 'telecel' ? 'Telecel' :
      normalizedPackageNetwork.includes('at') ? 'AirtelTigo' :
      packageNetwork;

    return {
      isValid: false,
      error: `This ${packageNetworkName} package cannot be purchased for a ${detectedNetworkName} number. Please select a ${packageNetworkName} package or use a ${packageNetworkName} phone number.`,
    };
  }

  return { isValid: true };
}



