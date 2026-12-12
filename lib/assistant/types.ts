export interface AssistantChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface AssistantFigure {
  label: string;
  value: string;
}

export interface AssistantSource {
  receipt_id: string;
  merchant: string | null;
  date: string | null;
  converted_amount: number | null;
  target_currency: string;
  category: string | null;
  is_demo?: boolean;
}

export interface AssistantInterpretedRange {
  start_date: string | null;
  end_date: string | null;
  label: string;
}

export interface AssistantResponsePayload {
  answer_text: string;
  interpreted_range: AssistantInterpretedRange;
  basis_note: string;
  figures: AssistantFigure[];
  sources: AssistantSource[];
  tool_trace_summary: string[];
  guard_fallback_used?: boolean;
  receipt_filter_query?: string;
}
