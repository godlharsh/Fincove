export type ReceiptStatus =
  | 'uploaded'
  | 'processing'
  | 'needs_review'
  | 'confirmed'
  | 'failed';

export type ImageQuality = 'good' | 'poor' | 'unreadable';

export type ValidationSeverity = 'error' | 'warning' | 'info';

export interface ValidationFlag {
  code: string;
  severity: ValidationSeverity;
  field: string | null;
  message: string;
}

export interface FieldConfidence {
  merchant: number;
  receipt_date: number;
  total_amount: number;
  original_currency: number;
  tax_amount: number;
  category: number;
}

export type PolicyType =
  | 'total_limit'
  | 'meal_limit'
  | 'restricted_category'
  | 'category_limit';

export type SplitMode = 'equal' | 'custom';

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export interface Receipt {
  id: string;
  user_id: string;
  file_path: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  file_hash: string;
  status: ReceiptStatus;
  merchant: string | null;
  receipt_date: string | null;
  total_amount: number | null;
  original_currency: string | null;
  tax_amount: number | null;
  category: string | null;
  field_confidence: FieldConfidence | null;
  validation_flags: ValidationFlag[] | null;
  duplicate_of: string | null;
  converted_amount: number | null;
  target_currency: string | null;
  exchange_rate: number | null;
  rate_date: string | null;
  extraction_error: string | null;
  detected_language: string | null;
  image_quality: ImageQuality | null;
  extracted_at: string | null;
  raw_extraction: Record<string, Json> | null;
  confirmed_at: string | null;
  user_edited_fields: string[] | null;
  conversion_error: string | null;
  is_demo: boolean;
  created_at: string;
  updated_at: string;
}

export interface ExchangeRateRow {
  id: string;
  base: string;
  quote: string;
  requested_date: string;
  rate_date: string;
  rate: number;
  source: string;
  fetched_at: string;
}

export interface ReceiptLineItem {
  id: string;
  receipt_id: string;
  user_id: string;
  description: string | null;
  quantity: number | null;
  unit_price: number | null;
  amount: number | null;
  created_at: string;
}

export interface UserSettings {
  user_id: string;
  display_name: string;
  default_currency: string;
  preferences: Record<string, Json>;
  created_at: string;
  updated_at: string;
}

export interface Policy {
  id: string;
  user_id: string;
  name: string;
  type: PolicyType;
  category: string | null;
  limit_amount: number | null;
  currency: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface Member {
  id: string;
  user_id: string;
  name: string;
  email: string | null;
  is_self: boolean;
  created_at: string;
}

export interface SplitGroup {
  id: string;
  user_id: string;
  receipt_id: string;
  paid_by_member_id: string | null;
  split_mode: SplitMode;
  needs_attention: boolean;
  original_total_snapshot: number | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface SplitShare {
  id: string;
  user_id: string;
  split_group_id: string;
  member_id: string;
  share_amount: number | null;
  share_percentage: number | null;
  is_settled: boolean;
  created_at: string;
}
