import { describe, it, expect } from "vitest";
import {
  applicantNameFor,
  generatePassportReference,
  isValidGhanaCard,
  isValidPastDate,
  normalizePassportStatus,
  normalizePhone,
  sanitizePassportAttachments,
  toLocalPhone,
  validatePassportForm,
} from "./passports";

const validForm = {
  surname: "Appau",
  firstName: "Gideon",
  middleName: "Yaw",
  gender: "male",
  dateOfBirth: "1995-04-12",
  birthTown: "Sunyani",
  nationality: "Ghanaian",
  height: "1.75 m",
  maritalStatus: "single",
  profession: "Trader",
  residenceCity: "Accra",
  suburb: "Osu",
  streetName: "Oxford Street",
  houseNo: "12",
  postalBox: "P.O. Box 123",
  phone: "055 035 6817",
  email: "gideon@example.com",
  schoolName: "Sunyani Secondary School",
  yearAttended: "2010",
  yearCompleted: "2013",
  schoolTown: "Sunyani",
  fatherName: "Kwame Appau",
  fatherHometown: "Berekum",
  fatherStatus: "alive",
  fatherPhone: "0244123456",
  motherName: "Akosua Appau",
  motherHometown: "Sunyani",
  motherStatus: "Deceased",
  grandName: "Yaa Appau",
  grandHometown: "Berekum",
  grandStatus: "Deceased",
  guarantor1Name: "Kofi Mensah",
  guarantor1Occupation: "Teacher",
  guarantor1Phone: "0201112233",
  guarantor2Name: "Ama Serwaa",
  guarantor2Occupation: "Nurse",
  guarantor2Phone: "0204445566",
  witnessName: "Kofi Boateng",
  witnessOccupation: "Teacher",
  witnessBusinessAddress: "Accra Academy, Bubuashie",
  witnessBusinessPhone: "0207778899",
  witnessResidentialAddress: "12 Ring Road, Accra",
};

const photo = (n = 100) => `data:image/png;base64,${"a".repeat(n)}`;

describe("passport status normalisation", () => {
  it("accepts valid statuses and rejects unknown ones", () => {
    expect(normalizePassportStatus("Ready")).toBe("ready");
    expect(normalizePassportStatus("processing")).toBe("processing");
    expect(normalizePassportStatus("done")).toBeNull();
  });
});

describe("date / card / phone helpers", () => {
  it("accepts a real past date and rejects impossible or future dates", () => {
    expect(isValidPastDate("1995-04-12")).toBe(true);
    expect(isValidPastDate("2019-02-30")).toBe(false);
    expect(isValidPastDate("2999-01-01")).toBe(false);
  });

  it("validates Ghana Card numbers", () => {
    expect(isValidGhanaCard("GHA-123456789-0")).toBe(true);
    expect(isValidGhanaCard("123")).toBe(false);
  });

  it("normalises phone numbers to digits", () => {
    expect(normalizePhone("055 035 6817")).toBe("0550356817");
  });

  it("converts +233 to local form and rejects mangled numbers", () => {
    expect(toLocalPhone("+233 55 035 6817")).toBe("0550356817");
    expect(toLocalPhone("0550356817")).toBe("0550356817");
    expect(toLocalPhone("2335503568")).toBeNull();
    expect(toLocalPhone("550356817")).toBeNull();
  });
});

describe("validatePassportForm", () => {
  it("accepts a complete form and normalises choices", () => {
    const result = validatePassportForm(validForm);
    expect(result.ok).toBe(true);
    expect(result.formData.gender).toBe("Male");
    expect(result.formData.maritalStatus).toBe("Single");
    expect(result.formData.fatherStatus).toBe("Alive");
    expect(result.formData.motherStatus).toBe("Deceased");
    expect(result.formData.phone).toBe("0550356817");
  });

  it("requires the core applicant, school, guarantor and witness fields", () => {
    const result = validatePassportForm({});
    expect(result.ok).toBe(false);
    for (const key of [
      "surname",
      "firstName",
      "gender",
      "dateOfBirth",
      "schoolName",
      "guarantor1Name",
      "guarantor2Phone",
      "witnessName",
      "witnessOccupation",
      "witnessBusinessAddress",
      "witnessBusinessPhone",
      "witnessResidentialAddress",
    ]) {
      expect(result.fieldErrors[key]).toBeTruthy();
    }
  });

  it("requires a living parent's phone but not a deceased parent's", () => {
    const result = validatePassportForm({
      ...validForm,
      fatherPhone: "",
      motherPhone: "",
    });
    expect(result.fieldErrors.fatherPhone).toBeTruthy();
    expect(result.fieldErrors.motherPhone).toBeFalsy();
  });

  it("treats a dash as no grandparent phone number", () => {
    const result = validatePassportForm({
      ...validForm,
      grandName: "Alou Dorcas",
      grandStatus: "Alive",
      grandPhone: "-",
    });
    expect(result.fieldErrors.grandPhone).toBeFalsy();
    expect(result.ok).toBe(true);
  });

  it("rejects two guarantors with the same number", () => {
    const result = validatePassportForm({
      ...validForm,
      guarantor2Phone: "0201112233",
    });
    expect(result.ok).toBe(false);
    expect(result.fieldErrors.guarantor2Phone).toMatch(/different/i);
  });

  it("rejects a completion year before the start year", () => {
    const result = validatePassportForm({
      ...validForm,
      yearAttended: "2015",
      yearCompleted: "2012",
    });
    expect(result.ok).toBe(false);
    expect(result.fieldErrors.yearCompleted).toMatch(/before/i);
  });
});

describe("sanitizePassportAttachments", () => {
  it("requires all three proof photos", () => {
    const result = sanitizePassportAttachments({});
    expect(result.ok).toBe(false);
    expect(result.fieldErrors.ghanaCardPhoto).toBeTruthy();
    expect(result.fieldErrors.birthCertificatePhoto).toBeTruthy();
    expect(result.fieldErrors.professionProofPhoto).toBeTruthy();
  });

  it("accepts three valid photos", () => {
    const result = sanitizePassportAttachments({
      ghanaCardPhoto: photo(),
      birthCertificatePhoto: photo(),
      professionProofPhoto: photo(),
    });
    expect(result.ok).toBe(true);
  });

  it("keeps the passport photo optional", () => {
    const result = sanitizePassportAttachments({
      ghanaCardPhoto: photo(),
      birthCertificatePhoto: photo(),
      professionProofPhoto: photo(),
      passportPhoto: photo(),
    });
    expect(result.ok).toBe(true);
    expect(result.attachments.passportPhoto).toBeTruthy();
    expect(result.fieldErrors.passportPhoto).toBeUndefined();

    const withoutPhoto = sanitizePassportAttachments({
      ghanaCardPhoto: photo(),
      birthCertificatePhoto: photo(),
      professionProofPhoto: photo(),
    });
    expect(withoutPhoto.ok).toBe(true);
    expect(withoutPhoto.attachments.passportPhoto).toBeUndefined();
  });

  it("rejects a passport photo that is not an image", () => {
    const result = sanitizePassportAttachments({
      ghanaCardPhoto: photo(),
      birthCertificatePhoto: photo(),
      professionProofPhoto: photo(),
      passportPhoto: "not-an-image",
    });
    expect(result.ok).toBe(false);
    expect(result.fieldErrors.passportPhoto).toBeTruthy();
    expect(result.attachments.passportPhoto).toBeUndefined();
  });
});

describe("reference and applicant name", () => {
  it("generates PPT references", () => {
    expect(generatePassportReference(new Date("2026-09-29"), () => 0)).toBe(
      "PPT-20260929-0000",
    );
  });

  it("joins first, middle and surname", () => {
    expect(applicantNameFor(validForm)).toBe("Gideon Yaw Appau");
  });
});
