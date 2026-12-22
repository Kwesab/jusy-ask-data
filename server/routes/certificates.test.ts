import { describe, it, expect } from "vitest";
import {
  applicantNameFor,
  generateCertificateReference,
  isValidGhanaCard,
  isValidPastDate,
  normalizeCertificateStatus,
  normalizeCertificateType,
  normalizePhone,
  sanitizeCertificateAttachments,
  validateCertificateForm,
} from "./certificates";

const validBusinessForm = {
  businessName1: "JEHUCAL E-Business Centre Ventures",
  natureOfBusiness: "General business",
  bizCity: "Sunyani",
  bizRegion: "Bono",
  resCity: "Sunyani",
  resRegion: "Bono",
  firstName: "Gideon",
  surname: "Appau",
  dateOfBirth: "1995-04-12",
  phone: "055 035 6817",
  ghanaCard: "gha-123456789-0",
};

const validBirthForm = {
  fullName: "Ama Mensah",
  sex: "female",
  dateOfBirth: "2019-02-03",
  hospitalBorn: "Sunyani Regional Hospital",
  motherName: "Akosua Mensah",
  fatherName: "Kofi Mensah",
  informant: "Akosua Mensah",
  ghanaCardNumber: "GHA-987654321-2",
};

describe("certificate type/status normalisation", () => {
  it("accepts valid types case-insensitively", () => {
    expect(normalizeCertificateType("Business")).toBe("business");
    expect(normalizeCertificateType(" BIRTH ")).toBe("birth");
  });

  it("rejects unknown types", () => {
    expect(normalizeCertificateType("marriage")).toBeNull();
    expect(normalizeCertificateType(undefined)).toBeNull();
  });

  it("accepts valid statuses and rejects unknown ones", () => {
    expect(normalizeCertificateStatus("Ready")).toBe("ready");
    expect(normalizeCertificateStatus("processing")).toBe("processing");
    expect(normalizeCertificateStatus("done")).toBeNull();
  });
});

describe("date / card / phone helpers", () => {
  it("accepts a real past date and rejects impossible or future dates", () => {
    expect(isValidPastDate("1995-04-12")).toBe(true);
    expect(isValidPastDate("2019-02-30")).toBe(false);
    expect(isValidPastDate("1899-12-31")).toBe(false);
    expect(isValidPastDate("12/04/1995")).toBe(false);
    expect(isValidPastDate("2999-01-01")).toBe(false);
  });

  it("validates Ghana Card format", () => {
    expect(isValidGhanaCard("GHA-123456789-0")).toBe(true);
    expect(isValidGhanaCard("gha-123456789-0")).toBe(true);
    expect(isValidGhanaCard("GHA-12345678-0")).toBe(false);
    expect(isValidGhanaCard("1234567890")).toBe(false);
  });

  it("strips formatting from phone numbers", () => {
    expect(normalizePhone("055 035 6817")).toBe("0550356817");
    expect(normalizePhone("+233 55 035 6817")).toBe("233550356817");
  });
});

describe("validateCertificateForm — business", () => {
  it("normalises and accepts a valid business application", () => {
    const result = validateCertificateForm("business", validBusinessForm);
    expect(result.ok).toBe(true);
    expect(result.fieldErrors).toEqual({});
    expect(result.formData.phone).toBe("0550356817");
    expect(result.formData.ghanaCard).toBe("GHA-123456789-0");
    expect(result.formData.bizCity).toBe("Sunyani");
  });

  it("flags every missing required field", () => {
    const result = validateCertificateForm("business", { natureOfBusiness: "General business" });
    expect(result.ok).toBe(false);
    expect(Object.keys(result.fieldErrors)).toEqual(
      expect.arrayContaining([
        "businessName1",
        "firstName",
        "surname",
        "dateOfBirth",
        "bizCity",
        "bizRegion",
        "resCity",
        "resRegion",
        "phone",
        "ghanaCard",
      ]),
    );
  });

  it("rejects malformed phone, Ghana Card and email values", () => {
    const result = validateCertificateForm("business", {
      ...validBusinessForm,
      phone: "05503568",
      ghanaCard: "GHA-12",
      email: "not-an-email",
    });
    expect(result.ok).toBe(false);
    expect(result.fieldErrors.phone).toMatch(/10-digit/);
    expect(result.fieldErrors.ghanaCard).toMatch(/GHA-123456789-0/);
    expect(result.fieldErrors.email).toMatch(/valid email/);
  });

  it("rejects non-object payloads and oversized fields", () => {
    expect(validateCertificateForm("business", null).ok).toBe(false);
    expect(validateCertificateForm("business", "nope").ok).toBe(false);
    const tooLong = validateCertificateForm("business", {
      ...validBusinessForm,
      occupation: "x".repeat(301),
    });
    expect(tooLong.ok).toBe(false);
    expect(tooLong.fieldErrors.occupation).toMatch(/too long/);
  });
});

describe("validateCertificateForm — birth", () => {
  it("accepts a valid birth registration and normalises sex", () => {
    const result = validateCertificateForm("birth", validBirthForm);
    expect(result.ok).toBe(true);
    expect(result.formData.sex).toBe("Female");
    expect(result.formData.ghanaCardNumber).toBe("GHA-987654321-2");
  });

  it("requires the core birth fields", () => {
    const result = validateCertificateForm("birth", { fullName: "Ama Mensah" });
    expect(result.ok).toBe(false);
    expect(Object.keys(result.fieldErrors)).toEqual(
      expect.arrayContaining([
        "sex",
        "dateOfBirth",
        "hospitalBorn",
        "motherName",
        "fatherName",
        "informant",
        "ghanaCardNumber",
      ]),
    );
  });

  it("rejects an unknown sex value", () => {
    const result = validateCertificateForm("birth", { ...validBirthForm, sex: "other" });
    expect(result.ok).toBe(false);
    expect(result.fieldErrors.sex).toMatch(/Male or Female/);
  });

  it("rejects a birth date in the future", () => {
    const result = validateCertificateForm("birth", { ...validBirthForm, dateOfBirth: "2999-01-01" });
    expect(result.ok).toBe(false);
    expect(result.fieldErrors.dateOfBirth).toMatch(/date of birth/);
  });
});

describe("sanitizeCertificateAttachments", () => {
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==";

  it("accepts valid image data URLs and drops junk", () => {
    const result = sanitizeCertificateAttachments({
      ghanaCardPhoto: png,
      signature: "https://example.com/hack.png",
    });
    expect(result.ok).toBe(false);
    expect(result.attachments.ghanaCardPhoto).toBe(png);
    expect(result.attachments.signature).toBeUndefined();
    expect(result.fieldErrors.signature).toMatch(/PNG, JPG or WEBP/);
  });

  it("allows empty attachments and rejects oversized ones", () => {
    expect(sanitizeCertificateAttachments(undefined).ok).toBe(true);
    expect(sanitizeCertificateAttachments({}).ok).toBe(true);
    const huge = `data:image/jpeg;base64,${"A".repeat(2_500_001)}`;
    const result = sanitizeCertificateAttachments({ ghanaCardPhoto: huge });
    expect(result.ok).toBe(false);
    expect(result.fieldErrors.ghanaCardPhoto).toMatch(/too large/);
  });
});

describe("generateCertificateReference", () => {
  it("builds a dated, prefixed reference", () => {
    const business = generateCertificateReference("business", new Date(2026, 8, 29), () => 0);
    const birth = generateCertificateReference("birth", new Date(2026, 8, 29), () => 0.5);
    expect(business).toBe("BIZ-20260929-0000");
    expect(birth).toMatch(/^BIR-20260929-[0-9A-Z]{4}$/);
    expect(birth.length).toBe(17);
  });
});

describe("applicantNameFor", () => {
  it("uses the person plus business name for business applications", () => {
    expect(
      applicantNameFor("business", { firstName: "Gideon", surname: "Appau", businessName1: "BTN" }),
    ).toBe("Gideon Appau (BTN)");
    expect(applicantNameFor("business", { businessName1: "BTN" })).toBe("BTN");
  });

  it("uses the applicant's name for birth applications", () => {
    expect(applicantNameFor("birth", { fullName: "Ama Mensah" })).toBe("Ama Mensah");
  });
});
