export interface VerbalTopic {
  id: string;
  topic_name: string;
  category: string;
  generator_key: string;
  pattern_notes: string;
  show_alphabet: boolean;
  select_count: 1 | 2;
  is_active: boolean;
  wrong_count: number;
}

export interface VerbalOption {
  code: string;
  text: string;
}

export interface VerbalOptionGroup {
  label: string;
  options: VerbalOption[];
}

export interface VerbalQuestion {
  id: string;
  topic_id: string;
  topic_name: string;
  generator_key: string;
  instruction: string;
  prompt: string;
  show_alphabet: boolean;
  select_count: 1 | 2;
  options?: VerbalOption[];
  option_groups?: VerbalOptionGroup[];
  correct_options: string[];
  explanation: string;
}

export interface VerbalPaper {
  paper_title: string;
  questions: VerbalQuestion[];
}