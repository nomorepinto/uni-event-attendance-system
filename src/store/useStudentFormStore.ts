import { create } from "zustand";
import { NO_ORGANIZATION_VALUE } from "@/lib/organizations";
import { memberItemKey } from "@/store/dynamodb-keys";
import type { Member } from "@/store/member-item";

/**
 * DynamoDB Member item (registration write)
 *
 * PK: MEMBER#(student_id)   // guests: MEMBER#(server-generated UUID)
 * SK: MEMBER#(student_id)   // guests: MEMBER#(server-generated UUID)
 * full_name: string        // studentName
 * student_id: string       // studentNumber (guests: assigned by the server)
 * course: string           // programYear (guests: empty)
 * department: string       // guests: empty
 * email: string            // never collected by the form
 * current_organization: string
 */
export interface StudentFormData {
  studentName: string;
  studentNumber: string;
  programYear: string;
  department: string;
  organizationSelection: string;
  isGuest: boolean;
}

interface StudentFormState extends StudentFormData {
  submitting: boolean;
  setFormData: (data: Partial<StudentFormData>) => void;
  setSubmitting: (submitting: boolean) => void;
  clearFormData: () => void;
  buildMemberItem: () => Member;
}

const emptyFormData: StudentFormData = {
  studentName: "",
  studentNumber: "",
  programYear: "",
  department: "",
  organizationSelection: "",
  isGuest: false,
};

export const useStudentFormStore = create<StudentFormState>((set, get) => ({
  ...emptyFormData,
  submitting: false,

  setFormData: (data) => set((state) => ({ ...state, ...data })),
  setSubmitting: (submitting) => set({ submitting }),

  clearFormData: () => set({ ...emptyFormData, submitting: false }),

  buildMemberItem: () => {
    const state = get();
    // Guests carry no student number/course/department; the server assigns a
    // crypto UUID that becomes the member key and the QR payload.
    const studentId = state.isGuest ? "" : state.studentNumber.trim();
    const key = memberItemKey(studentId);
    return {
      PK: key,
      SK: key,
      full_name: state.studentName.trim(),
      student_id: studentId,
      course: state.isGuest ? "" : state.programYear.trim(),
      department: state.isGuest ? "" : state.department.trim(),
      email: "",
      current_organization:
        state.organizationSelection === NO_ORGANIZATION_VALUE
          ? ""
          : state.organizationSelection,
      registration_version: 0,
    };
  },
}));
