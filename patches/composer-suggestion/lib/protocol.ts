import type {
  SuggestionContext,
  SuggestionMessage,
  SuggestionRequestInput,
  SuggestionResultPayload,
  SuggestionResultStatus,
  SuggestionRole,
  SuggestionSessionOverview,
} from '../../../src/payload-kit/bridge.js';

export type {
  SuggestionContext,
  SuggestionMessage,
  SuggestionRequestInput,
  SuggestionResultPayload,
  SuggestionResultStatus,
  SuggestionRole,
  SuggestionSessionOverview,
};

export const MAX_CONTEXT_MESSAGES = 8;
export const MAX_CONTEXT_CHARS = 4000;
export const MAX_TITLE_CHARS = 120;
export const MAX_FIELD_CHARS = 80;
export const MAX_MESSAGE_CHARS = 3600;
export const MAX_LAST_ASSISTANT_CHARS = 1800;
export const MAX_LAST_USER_CHARS = 600;
export const MAX_OLDER_MESSAGE_CHARS = 350;

export const OPENAI_CHAT_PATH = '/chat/completions';
export const OPENAI_RESPONSES_PATH = '/responses';
export const ANTHROPIC_MESSAGES_PATH = '/messages';
