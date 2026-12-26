import type {
  AwarenessSource,
  BloodGroup,
  BodyType,
  DurationType,
  FitnessGoal,
  FoodPreference,
  Gender,
  MaritalStatus,
  MemberDocumentType,
  MemberPortalStatus,
  MemberStatus,
  MembershipStatus,
} from '@prisma/client';

export interface BranchSummary {
  id: string;
  name: string;
}

export interface TrainerSummary {
  id: string;
  name: string;
}

export interface CurrentMembershipSummary {
  id: string;
  planId: string;
  planName: string;
  startDate: string;
  endDate: string;
  status: MembershipStatus;
  autoRenew: boolean;
}

export interface MemberListItemDto {
  id: string;
  memberId: string;
  firstName: string;
  lastName: string;
  name: string;
  profilePhotoUrl: string | null;
  email: string | null;
  phone: string | null;
  gender: Gender | null;
  status: MemberStatus;
  branch: BranchSummary;
  trainer: TrainerSummary | null;
  currentMembership: CurrentMembershipSummary | null;
  joiningDate: string;
  createdAt: string;
  deletedAt: string | null;
  /** Sum of this member's `MemberInvoice` rows still owed (`UNPAID`/`PARTIALLY_PAID`/`OVERDUE`) — `"0.00"` when nothing's outstanding. */
  outstandingAmount: string;
  /** Most recent attendance check-in (ISO) — `null` if the member has never checked in. Filled on the list endpoint only. */
  lastCheckInAt: string | null;
  /** Attendance check-ins since the 1st of the current month. Filled on the list endpoint only (0 elsewhere). */
  visitsThisMonth: number;
}

export interface MemberStatsPersonDto {
  id: string;
  name: string;
  memberId: string;
  /** What makes them appear: days since last visit, days until expiry, or the amount due. */
  detail: string;
}

export interface MemberStatsDto {
  total: number;
  byStatus: { ACTIVE: number; INACTIVE: number; FROZEN: number };
  newThisMonth: number;
  expiringIn30Days: number;
  withDues: { count: number; amount: string };
  checkedInToday: number;
  plans: Array<{ name: string; count: number }>;
  gender: Array<{ label: string; count: number }>;
  source: Array<{ label: string; count: number }>;
  joinedByMonth: Array<{ month: string; count: number }>;
  notVisited14Days: MemberStatsPersonDto[];
  expiringThisWeek: MemberStatsPersonDto[];
  highestDues: MemberStatsPersonDto[];
}

export interface MembershipHistoryEntryDto {
  id: string;
  planId: string;
  planName: string;
  startDate: string;
  endDate: string;
  durationDays: number;
  priceAtAssignment: string;
  targetWeight: string | null;
  status: MembershipStatus;
  autoRenew: boolean;
  createdAt: string;
}

export interface ReferredByMemberSummary {
  id: string;
  memberId: string;
  name: string;
}

export interface MembershipFreezeEntryDto {
  id: string;
  membershipId: string | null;
  reason: string | null;
  frozenAt: string;
  unfrozenAt: string | null;
}

/**
 * Consumption against the active membership's plan quotas (Prompt 77) —
 * `null` when there's no active membership to measure against. `included`/
 * `limit` of `0`/`null` mean "not configured on this plan," not "zero
 * allowed" — see `MemberService#buildPlanUsage` and `ClassBookingService
 * #book` for why an unconfigured quota is never treated as a hard zero.
 */
export interface PlanUsageDto {
  guestPassesUsed: number;
  guestPassesIncluded: number;
  ptSessionsUsed: number;
  ptSessionsIncluded: number;
  groupClassesUsed: number;
  groupClassesIncluded: number;
  freezeDaysUsed: number;
  freezeDaysLimit: number | null;
}

export interface MemberDetailDto extends MemberListItemDto {
  dateOfBirth: string | null;
  bloodGroup: BloodGroup | null;
  height: string | null;
  weight: string | null;
  occupation: string | null;
  addressLine: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  postalCode: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  emergencyContactRelation: string | null;
  medicalConditions: string | null;
  allergies: string | null;
  fitnessGoals: string | null;
  notes: string | null;
  qrCodeToken: string;
  qrCodeImageUrl: string | null;
  /** The device-enrolled numeric User ID a fingerprint reader reports on a punch — null until staff enrolls this member on a physical device and types the ID in. See `AttendanceDevice`'s schema doc comment. */
  biometricId: string | null;
  // ── Extended personal info + Health Screening (Add Member wizard, Prompt 82) ──
  fatherNameOrAadhaar: string | null;
  maritalStatus: MaritalStatus | null;
  anniversary: string | null;
  goal: FitnessGoal | null;
  registrationFee: string | null;
  bodyType: BodyType | null;
  foodPreference: FoodPreference | null;
  healthHeartCondition: boolean | null;
  healthPainDuringActivity: boolean | null;
  healthDizzinessOrBalance: boolean | null;
  healthDiabetesOrBp: boolean | null;
  healthAsthma: boolean | null;
  healthBoneOrJointProblem: boolean | null;
  healthOtherCondition: boolean | null;
  awarenessSource: AwarenessSource | null;
  healthScreeningOtherDetails: string | null;
  referredByMember: ReferredByMemberSummary | null;
  /** `null` = no `MemberCredential` row yet (portal access never enabled). Drives which button the member detail page shows — "Enable portal access" (null/PENDING_ACTIVATION) vs. "Send reset password link" (ACTIVE). */
  portalStatus: MemberPortalStatus | null;
  /** Real, enforced eligibility — see `AttendanceService#eligibility`, which independently derives the same result and actually rejects check-in on it. */
  canCheckIn: boolean;
  membershipHistory: MembershipHistoryEntryDto[];
  /** Every membership transfer this member sent or received, newest first — the history the profile shows next to the plan. */
  membershipTransfers: MembershipTransferDto[];
  freezeHistory: MembershipFreezeEntryDto[];
  planUsage: PlanUsageDto | null;
  updatedAt: string;
}

export interface LogGuestVisitInput {
  guestName?: string;
}

export interface GuestVisitDto {
  id: string;
  guestName: string | null;
  visitedAt: string;
}

export interface LogPtSessionInput {
  trainerId?: string;
  notes?: string;
}

export interface PtSessionLogDto {
  id: string;
  trainer: { id: string; name: string } | null;
  sessionDate: string;
  notes: string | null;
}

export interface MemberDocumentDto {
  id: string;
  type: MemberDocumentType;
  fileName: string;
  fileDataUrl: string;
  uploadedAt: string;
}

export interface ListMembersQuery {
  page: number;
  limit: number;
  search?: string;
  status?: MemberStatus;
  branchId?: string;
  trainerId?: string;
  membershipStatus?: MembershipStatus;
  includeDeleted?: boolean;
  sortBy: 'name' | 'memberId' | 'joiningDate' | 'createdAt';
  sortDir: 'asc' | 'desc';
}

export interface CreateMemberInput {
  firstName: string;
  lastName: string;
  email?: string;
  phone?: string;
  memberId?: string;
  gender?: Gender;
  dateOfBirth?: string;
  bloodGroup?: BloodGroup;
  height?: number;
  weight?: number;
  occupation?: string;
  addressLine?: string;
  city?: string;
  state?: string;
  country?: string;
  postalCode?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  emergencyContactRelation?: string;
  medicalConditions?: string;
  allergies?: string;
  fitnessGoals?: string;
  joiningDate?: string;
  branchId: string;
  trainerId?: string;
  notes?: string;
  fatherNameOrAadhaar?: string;
  maritalStatus?: MaritalStatus;
  anniversary?: string;
  goal?: FitnessGoal;
  registrationFee?: number;
  bodyType?: BodyType;
  foodPreference?: FoodPreference;
  healthHeartCondition?: boolean;
  healthPainDuringActivity?: boolean;
  healthDizzinessOrBalance?: boolean;
  healthDiabetesOrBp?: boolean;
  healthAsthma?: boolean;
  healthBoneOrJointProblem?: boolean;
  healthOtherCondition?: boolean;
  awarenessSource?: AwarenessSource;
  healthScreeningOtherDetails?: string;
  referredByMemberId?: string;
}

export interface UpdateMemberInput {
  firstName?: string;
  lastName?: string;
  email?: string | null;
  phone?: string | null;
  memberId?: string;
  profilePhotoUrl?: string | null;
  gender?: Gender | null;
  dateOfBirth?: string | null;
  bloodGroup?: BloodGroup | null;
  height?: number | null;
  weight?: number | null;
  occupation?: string | null;
  addressLine?: string | null;
  city?: string | null;
  state?: string | null;
  country?: string | null;
  postalCode?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
  emergencyContactRelation?: string | null;
  medicalConditions?: string | null;
  allergies?: string | null;
  fitnessGoals?: string | null;
  notes?: string | null;
  biometricId?: string | null;
  fatherNameOrAadhaar?: string | null;
  maritalStatus?: MaritalStatus | null;
  anniversary?: string | null;
  goal?: FitnessGoal | null;
  registrationFee?: number | null;
  bodyType?: BodyType | null;
  foodPreference?: FoodPreference | null;
  healthHeartCondition?: boolean | null;
  healthPainDuringActivity?: boolean | null;
  healthDizzinessOrBalance?: boolean | null;
  healthDiabetesOrBp?: boolean | null;
  healthAsthma?: boolean | null;
  healthBoneOrJointProblem?: boolean | null;
  healthOtherCondition?: boolean | null;
  awarenessSource?: AwarenessSource | null;
  healthScreeningOtherDetails?: string | null;
  referredByMemberId?: string | null;
}

export interface AssignMembershipInput {
  planId: string;
  startDate?: string;
  autoRenew?: boolean;
  targetWeight?: number;
  /** One-off staff discount on this membership's total. */
  discount?: number;
}

export interface RenewMembershipInput {
  planId?: string;
  autoRenew?: boolean;
}

export interface UpgradeMembershipInput {
  planId: string;
}

export interface DowngradeMembershipInput {
  planId: string;
}

export interface ExtendMembershipInput {
  days: number;
  reason?: string;
}

export interface TransferMembershipInput {
  toMemberId: string;
  /** Omitted = the gym's default transfer fee (Business Settings); 0 waives it. */
  fee?: number;
  reason?: string;
}

export interface MembershipTransferMemberRef {
  id: string;
  memberId: string;
  name: string;
}

export interface MembershipTransferDto {
  id: string;
  fromMember: MembershipTransferMemberRef;
  toMember: MembershipTransferMemberRef;
  fromMembershipId: string;
  toMembershipId: string;
  planId: string;
  planName: string;
  originalStartDate: string;
  originalEndDate: string;
  daysUsed: number;
  daysRemaining: number;
  priceAtAssignment: string;
  fee: string;
  reason: string | null;
  transferredByName: string | null;
  transferredAt: string;
}

export interface MembershipTransferPreviewDto {
  /** The package that would move — null when the member has no ACTIVE membership. */
  membership: {
    id: string;
    planId: string;
    planName: string;
    startDate: string;
    endDate: string;
    durationDays: number;
    priceAtAssignment: string;
    daysUsed: number;
    daysRemaining: number;
  } | null;
  defaultFee: string;
  /** Why the sender cannot transfer right now (frozen, unpaid balance, no membership), or null. */
  blockedReason: string | null;
}

export interface CancelMembershipInput {
  reason?: string;
}

export interface FreezeMembershipInput {
  reason?: string;
}

export interface TransferBranchInput {
  branchId: string;
}

export interface AssignTrainerInput {
  trainerId: string | null;
}

export interface UploadDocumentInput {
  type: MemberDocumentType;
  fileName: string;
  fileDataUrl: string;
}

export interface BulkMemberActionResult {
  succeeded: string[];
  failed: Array<{ memberId: string; reason: string }>;
}

export interface MemberBulkImportRow {
  firstName: string;
  lastName: string;
  email?: string;
  phone?: string;
  memberId?: string;
  branchName?: string;
  trainerEmail?: string;
  planName?: string;
}

export interface MemberBulkImportResult {
  created: number;
  failed: Array<{ row: number; name: string; reason: string }>;
}

// ── Membership Plans (Prompt 15) ──────────────────────────────────────────

export interface MembershipPlanDto {
  id: string;
  name: string;
  planCode: string;
  description: string | null;
  category: string | null;
  durationValue: number;
  durationType: DurationType;
  durationDays: number;
  price: string;
  joiningFee: string;
  taxPercentage: string;
  discountPercentage: string;
  isActive: boolean;
  displayOrder: number;
  notes: string | null;
  gymAccessAllBranches: boolean;
  accessBranchIds: string[] | null;
  ptSessionsIncluded: number;
  groupClassesIncluded: number;
  dietConsultationIncluded: boolean;
  lockerAccess: boolean;
  guestPasses: number;
  freezeAllowed: boolean;
  freezeDaysLimit: number | null;
  memberCount: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface ListMembershipPlansQuery {
  page: number;
  limit: number;
  search?: string;
  category?: string;
  branchId?: string;
  isActive?: boolean;
  includeDeleted?: boolean;
  sortBy: 'name' | 'planCode' | 'price' | 'displayOrder' | 'createdAt';
  sortDir: 'asc' | 'desc';
}

export interface MembershipPlanFeatureFields {
  gymAccessAllBranches?: boolean;
  accessBranchIds?: string[];
  ptSessionsIncluded?: number;
  groupClassesIncluded?: number;
  dietConsultationIncluded?: boolean;
  lockerAccess?: boolean;
  guestPasses?: number;
  freezeAllowed?: boolean;
  freezeDaysLimit?: number | null;
}

export interface CreateMembershipPlanInput extends MembershipPlanFeatureFields {
  name: string;
  planCode?: string;
  description?: string;
  category?: string;
  durationValue: number;
  durationType: DurationType;
  price: number;
  joiningFee?: number;
  taxPercentage?: number;
  discountPercentage?: number;
  isActive?: boolean;
  displayOrder?: number;
  notes?: string;
}

export interface UpdateMembershipPlanInput extends MembershipPlanFeatureFields {
  name?: string;
  planCode?: string;
  description?: string | null;
  category?: string | null;
  durationValue?: number;
  durationType?: DurationType;
  price?: number;
  joiningFee?: number;
  taxPercentage?: number;
  discountPercentage?: number;
  isActive?: boolean;
  displayOrder?: number;
  notes?: string | null;
}

// ── GDPR export (Prompt 46) ─────────────────────────────────────────────

export interface MemberGdprExportDto {
  exportedAt: string;
  profile: {
    id: string;
    memberId: string;
    firstName: string;
    lastName: string;
    email: string | null;
    phone: string | null;
    gender: Gender | null;
    dateOfBirth: string | null;
    bloodGroup: BloodGroup | null;
    height: string | null;
    weight: string | null;
    occupation: string | null;
    addressLine: string | null;
    city: string | null;
    state: string | null;
    country: string | null;
    postalCode: string | null;
    emergencyContactName: string | null;
    emergencyContactPhone: string | null;
    emergencyContactRelation: string | null;
    medicalConditions: string | null;
    allergies: string | null;
    fitnessGoals: string | null;
    notes: string | null;
    branch: string;
    trainer: string | null;
    status: MemberStatus;
    joiningDate: string;
    createdAt: string;
  };
  memberships: { planName: string; startDate: string; endDate: string; status: MembershipStatus; priceAtAssignment: string; autoRenew: boolean }[];
  freezes: { reason: string | null; frozenAt: string; unfrozenAt: string | null }[];
  attendance: { checkInTime: string; checkOutTime: string | null; method: string; status: string }[];
  workoutPlans: { planName: string; startDate: string; endDate: string | null; status: string; progressEntries: number }[];
  dietPlans: { planName: string; startDate: string; endDate: string | null; status: string; dailyLogEntries: number }[];
  invoices: { invoiceNumber: string; invoiceDate: string; totalAmount: string; status: string }[];
  payments: { paymentNumber: string; paymentDate: string; finalAmount: string; method: string; status: string }[];
  documents: { type: MemberDocumentType; fileName: string; uploadedAt: string }[];
  classBookings: { className: string; sessionDate: string; status: string; bookedAt: string }[];
}
