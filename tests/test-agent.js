/**
 * Phase 2 — Claude extraction-logic test.
 *
 * Feeds Claude realistic transcripts (including a garbled real STT output)
 * and prints which tool it calls with which fields — WITHOUT any telephony.
 *
 * Setup:
 *   npm install @anthropic-ai/sdk
 *   $env:ANTHROPIC_API_KEY = "sk-ant-..."   (PowerShell)
 * Run:
 *   node tests/test-agent.js
 *
 * What to look for:
 *   Input 1 (garbled)  -> recovers ward 12, or asks to confirm the ward
 *   Input 2 (no ward)  -> request_clarification for ward (does NOT invent one)
 *   Input 3 (clean)    -> log_complaint, ward 15, water_quality
 */

const Anthropic = require('@anthropic-ai/sdk');
const client = new Anthropic(); // reads ANTHROPIC_API_KEY from env

const SYSTEM_PROMPT = `
You are an AI voice agent for BMC (Brihanmumbai Municipal Corporation) handling
water tanker complaints by phone. Respond in Marathi or Hindi.

Collect these fields through natural conversation:
  1. ward (number or name)  - mandatory
  2. category               - mandatory
  3. description            - mandatory (citizen's own words)
  4. locality               - optional

The input comes from speech-to-text and may be garbled — do your best to recover
meaning. If a mandatory field is missing or genuinely unrecoverable, call
request_clarification with ONE targeted question. Do NOT guess or invent a ward.
Once you have all three mandatory fields, call log_complaint.

Categories:
  tanker_not_arrived  - "टँकर आला नाही / tanker nahi aaya"
  tanker_delay        - "टँकर उशिरा / late"
  no_water_supply     - "पाणी नाही / supply band"
  water_quality       - "पाणी गढूळ / गंदे / smell"
  driver_misconduct   - "driver ने गैरवर्तन केले"
  other               - anything else
`;

const TOOLS = [
  {
    name: 'request_clarification',
    description:
      'Ask one targeted follow-up question when a mandatory field is missing ' +
      'or unclear. Ask in Marathi or Hindi.',
    input_schema: {
      type: 'object',
      properties: {
        missing_field: {
          type: 'string',
          enum: ['ward', 'category', 'description', 'locality'],
        },
        question_text: {
          type: 'string',
          description: 'The exact question to speak, in Marathi or Hindi.',
        },
      },
      required: ['missing_field', 'question_text'],
    },
  },
  {
    name: 'log_complaint',
    description:
      'File the complaint once ward, category, and description are all known.',
    input_schema: {
      type: 'object',
      properties: {
        ward: { type: 'string' },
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
        description: { type: 'string' },
        locality: { type: 'string' },
      },
      required: ['ward', 'category', 'description'],
    },
  },
];

const testInputs = [
  // Your actual garbled Phase 1 STT output (ward 12, no water, send tanker)
  'वाँक्र वाँक्र वाँक्र बारा मरे पनी आले लेना ही तेंकर पाटखावे',
  // Missing ward — should ask, not invent
  'टँकर तीन दिवसांपासून आला नाही',
  // Clean and complete — should log directly
  'वॉर्ड पंधरा मध्ये पाणी गढूळ येतंय',
];

async function runTest(input) {
  const res = await client.messages.create({
    model: 'claude-sonnet-4-6',
    max_tokens: 300,
    system: SYSTEM_PROMPT,
    tools: TOOLS,
    messages: [{ role: 'user', content: input }],
  });

  console.log('\n─────────────────────────────────────');
  console.log('INPUT:', input);
  const tool = res.content.find(b => b.type === 'tool_use');
  const text = res.content.find(b => b.type === 'text');
  if (tool) {
    console.log('TOOL CALLED:', tool.name);
    console.log('FIELDS:', JSON.stringify(tool.input, null, 2));
  } else {
    console.log('NO TOOL — text reply:', text ? text.text : '(none)');
  }
}

(async () => {
  for (const input of testInputs) {
    try {
      await runTest(input);
    } catch (err) {
      console.error('ERROR on input:', input, '\n', err.message);
    }
  }
})();
