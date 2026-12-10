export {
  AI_EXAM_CHUNK_LIMIT_PER_MATERIAL,
  AI_EXAM_DEFAULT_DURATION_MINUTES,
  AI_EXAM_DEFAULT_QUESTIONS,
  AI_EXAM_MAX_DURATION_MINUTES,
  AI_EXAM_MAX_INPUT_CHARS,
  AI_EXAM_MAX_MATERIALS,
  AI_EXAM_MAX_QUESTIONS,
  AI_EXAM_MIN_DURATION_MINUTES,
  AI_EXAM_MIN_QUESTIONS,
  AI_EXAM_SUBMIT_GRACE_SECONDS,
  AI_EXAM_WEAK_TOPIC_THRESHOLD,
} from "./ai-exam";
export { AI_EMBEDDING_DIMENSIONS, aiEmbeddingModelId } from "./ai-embeddings";
export { dsrExportArchiveKey, dsrExportPrefix } from "./dsr-exports";
export {
  MATERIAL_PAGE_IMAGE_MAX_PER_MATERIAL,
  MATERIAL_PAGE_RENDER_JOB_OPTIONS,
  materialPageImageKey,
  materialPageImagePrefix,
  materialPageRenderJobId,
  parseMaterialPageImageKey,
} from "./material-page-images";
export { DOMAIN_EVENTS, ERPNEXT_DOC_EVENT_MAP } from "./events";
export type { DomainEvent } from "./events";
export { ERROR_CODES } from "./errors";
export { LEGAL_DOCUMENT_VERSIONS } from "./legal";
export type { ErrorCode } from "./errors";
export { NOTIFICATION_TYPES, MANDATORY_NOTIFICATION_TYPES } from "./notifications";
export type { NotificationType } from "./notifications";
export { PERMISSIONS, ROLE_PERMISSIONS } from "./permissions";
export {
  defaultSchoolDaysForCountry,
  SCHOOL_WEEK_MONDAY_TO_FRIDAY,
  SCHOOL_WEEK_SUNDAY_TO_THURSDAY,
} from "./school-days";
export type { Permission } from "./permissions";
export {
  DEAD_LETTER_QUEUE_NAMES,
  EXAM_GENERATION_JOB_OPTIONS,
  INGESTION_JOB_OPTIONS,
  JOB_NAMES,
  QUEUE_NAMES,
} from "./queues";
export type { DeadLetterQueueName, JobName, QueueName } from "./queues";
export {
  JTI_DENYLIST_PREFIX,
  REALTIME_TICKET,
  REALTIME_TICKET_USED_PREFIX,
} from "./realtime-ticket";
export {
  ROLES,
  ASSIGNABLE_ROLES,
  MOBILE_ONLY_ROLES,
  PLATFORM_ROLES,
  SCHOOL_STAFF_ROLES,
  canChangeRoleOf,
  isMobileOnly,
  isPlatformRole,
} from "./roles";
export type { AssignableRole, PlatformRole, Role } from "./roles";
export {
  FEATURE_FLAGS,
  flagDefault,
  type FeatureFlagDefinition,
  type FlagName,
} from "./feature-flags";
export {
  FEATURE_AUDIENCES,
  FEATURE_KEY_PATTERN,
  FEATURE_KEYS,
  FEATURE_USAGE_UNITS,
  FEATURES,
  isFeatureKey,
  isLicensableAudience,
  LICENSABLE_AUDIENCES,
} from "./features";
export type { FeatureAudience, FeatureDefinition, FeatureKey, FeatureUsageUnit } from "./features";
export { PAYMENT_PURPOSES } from "./payment-purposes";
export type { PaymentPurpose } from "./payment-purposes";
export { SUBSCRIPTION_STATUSES } from "./subscription-status";
export type { SubscriptionStatus } from "./subscription-status";
export {
  SERVABLE_UPLOAD_SCAN_STATUSES,
  UPLOAD_SCAN_STATUSES,
  UPLOAD_SCAN_TARGETS,
  isServableUploadScanStatus,
} from "./upload-scan";
export type { UploadScanStatus, UploadScanTarget } from "./upload-scan";
export {
  INCLUDED_STORAGE_BYTES,
  STORAGE_ADDON_PLAN_CODES,
  STORAGE_ADDON_TIERS,
  isStorageAddonPlanCode,
} from "./storage-addon";
export {
  isAllowedLicensePaymentLink,
  LICENSE_AI_STOP_WARNING_DAYS,
  LICENSE_NONPAYMENT_GRACE_DAYS,
  LICENSE_PAYMENT_LINK_HOSTS,
  LICENSE_PAYMENT_LINK_MAX_LENGTH,
  licenseAiStopDate,
} from "./payment-links";
export type { StorageAddonPlanCode } from "./storage-addon";
