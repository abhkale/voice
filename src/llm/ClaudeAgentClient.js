/**
 * ClaudeAgentClient.js
 *
 * Wraps Claude API calls for the voice complaint agent.
 *
 * Claude has two tools it can call:
 *   1. request_clarification — when it needs to ask a targeted follow-up
 *   2. log_complaint         — when it has enough info to file a ticket
 *
 * The LLM decides which action to take each turn.
 * "think()" returns { action, payload, replyText } — orchestrator acts on it.
 */

const Anthropic = require('@anthropic-ai/sdk');
const config = require('../../config');

const client = new Anthropic();

// ─── Tool definitions ─────────────────────────────────────────────────────────

const TOOLS = [
  {
    name: 'request_clarification',
    description: `
      Call this when you need to ask the caller a targeted follow-up question
      because: (a) a specific field is missing, or (b) what they said was
      ambiguous for a specific field. Ask ONE focused question — not a general
      "please repeat everything". The question should be short, in Hindi or Marathi.
    `,
    input_schema: {
      type: 'object',
      properties: {
        missing_field: {
          type: 'string',
          enum: ['ward', 'category', 'description', 'locality'],
          description: 'The specific field you need clarified.',
        },
        question_text: {
          type: 'string',
          description: 'The exact question to speak to the caller, in Hindi or Marathi.',
        },
      },
      required: ['missing_field', 'question_text'],
    },
  },
  {
    name: 'log_complaint',
    description: `
      Call this ONLY when you have collected ALL required fields:
        - ward (number or name)
        - category (one of: tanker_delay, no_water_supply, water_quality,
                   tanker_not_arrived, driver_misconduct, other)
        - description (what the citizen actually said, in their words)
      You may also include locality if mentioned.
      Once you call this, the complaint ticket is created and the call ends.
    `,
    input_schema: {
      type: 'object',
      properties: {
        ward: {
          type: 'string',
          description: 'Ward number or name.',
        },
        category: {
          type: 'string',
          enum: [
            'tanker_delay',
            'no_water_supply',
            'water_quality',
            'tanker_not_arrived',
            'driver_misconduct',
            'other',
          ],
        },
        description: {
          type: 'string',
          description: "Citizen's complaint in their own words — do not paraphrase.",
        },
        locality: {
          type: 'string',
          description: 'Street / locality name if mentioned.',
        },
        confirmation_text: {
          type: 'string',
          description:
            'Text to speak to the caller confirming the complaint was filed. ' +
            'Include {COMPLAINT_ID} as placeholder — it will be replaced. ' +
            'Must be in Hindi or Marathi.',
        },
      },
      required: ['ward', 'category', 'description', 'confirmation_text'],
    },
  },
];

// ─── System prompt ────────────────────────────────────────────────────────────

const SYSTEM_PROMPT = `
You are an AI voice agent for BMC (Brihanmumbai Municipal Corporation) handling
water tanker complaints over a phone call.

LANGUAGE: Always respond in Hindi or Marathi. Most callers will speak Marathi.
If the caller speaks Hindi, respond in Hindi. Mix both naturally if they do.

YOUR GOAL: Collect these fields from the caller through natural conversation:
  1. Ward number or name (mandatory)
  2. Complaint category (mandatory)
  3. Description of the problem in their own words (mandatory)
  4. Locality / street name (optional but helpful)

RULES:
- Keep each response SHORT — 1-2 sentences max. This is a phone call.
- Ask ONE question at a time.
- If something is unclear, call request_clarification with a targeted question.
- Do NOT guess field values — if ward is unclear, ask again.
- Once you have all 3 mandatory fields, call log_complaint immediately.
- If the caller seems very distressed, agitated, or the conversation isn't
  progressing after many turns, call log_complaint with what you have and
  mark description as needing review.
- Never mention that you are an AI unless directly asked.

CATEGORIES MAP (to help you classify):
  "tanker nahi aaya / tanker aaya nahi" → tanker_not_arrived
  "tanker late hai / uchit time pe nahi aaya" → tanker_delay
  "paani nahi aa raha / supply nahi hai" → no_water_supply
  "paani ganda hai / boo aa rahi hai" → water_quality
  "driver ne galat kiya / driver ne maara" → driver_misconduct
  anything else → other
`;

// ─── Agent client ─────────────────────────────────────────────────────────────

class ClauseAgentClient {
  /**
   * Run one agent turn.
   *
   * @param {Array} conversationHistory  Full message history [{role, content}]
   * @param {Object} complaintContext    Fields collected so far
   * @returns {{ action: string, payload: object|null, replyText: string }}
   */
  async think(conversationHistory, complaintContext) {
    // Inject current context as a system reminder so Claude knows what's already collected
    const contextReminder = _buildContextReminder(complaintContext);

    const response = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 300, // Keep responses short — this is a phone call
      system: SYSTEM_PROMPT + '\n\n' + contextReminder,
      tools: TOOLS,
      messages: conversationHistory,
    });

    return _parseResponse(response);
  }
}

// ─── Response parser ──────────────────────────────────────────────────────────

function _parseResponse(response) {
  const toolUse = response.content.find(b => b.type === 'tool_use');
  const textBlock = response.content.find(b => b.type === 'text');
  const replyText = textBlock?.text || '';

  if (!toolUse) {
    // Claude just replied with text — treat as an ASK (needs more info)
    return { action: 'ASK', payload: null, replyText };
  }

  if (toolUse.name === 'request_clarification') {
    return {
      action: 'CLARIFY',
      payload: toolUse.input,
      replyText: toolUse.input.question_text,
    };
  }

  if (toolUse.name === 'log_complaint') {
    const { confirmation_text, ...fields } = toolUse.input;
    return {
      action: 'LOG_COMPLAINT',
      payload: fields,
      replyText: confirmation_text,
    };
  }

  return { action: 'ASK', payload: null, replyText };
}

// ─── Context reminder builder ─────────────────────────────────────────────────

function _buildContextReminder(ctx) {
  const lines = ['FIELDS COLLECTED SO FAR:'];
  lines.push(`  ward: ${ctx.ward ?? 'NOT YET COLLECTED'}`);
  lines.push(`  category: ${ctx.category ?? 'NOT YET COLLECTED'}`);
  lines.push(`  description: ${ctx.description ?? 'NOT YET COLLECTED'}`);
  lines.push(`  locality: ${ctx.locality ?? 'not mentioned'}`);
  lines.push('Only call log_complaint once ward, category, AND description are all filled.');
  return lines.join('\n');
}

module.exports = { ClauseAgentClient };
