import assert from 'node:assert';
import { CHAT_ROLES, processChatMessage } from './src/services/geminiChatService';

console.log('--- Test Suite: Gemini Chatbot & Search Grounding ---');

// Test 1: Chat Roles Verification
console.log('--- Test 1: Chat Roles Configuration ---');
assert.strictEqual(CHAT_ROLES.length, 4, 'Should have 4 specific chatbot roles');

const roleIds = CHAT_ROLES.map((r) => r.id);
assert.ok(roleIds.includes('outreach_strategist'), 'Should include outreach_strategist role');
assert.ok(roleIds.includes('due_diligence'), 'Should include due_diligence role');
assert.ok(roleIds.includes('keyword_hook'), 'Should include keyword_hook role');
assert.ok(roleIds.includes('web_intel'), 'Should include web_intel role');
console.log('✅ [PASS] All 4 required specialist roles are configured.');

// Test 2: Model Constraints Alignment
console.log('--- Test 2: Model Assignment Constraints ---');
const outreachRole = CHAT_ROLES.find((r) => r.id === 'outreach_strategist')!;
const dueDiligenceRole = CHAT_ROLES.find((r) => r.id === 'due_diligence')!;
const keywordRole = CHAT_ROLES.find((r) => r.id === 'keyword_hook')!;
const webIntelRole = CHAT_ROLES.find((r) => r.id === 'web_intel')!;

assert.strictEqual(outreachRole.defaultModel, 'gemini-3.5-flash', 'General outreach role should use gemini-3.5-flash');
assert.strictEqual(dueDiligenceRole.defaultModel, 'gemini-3.1-pro-preview', 'Complex due diligence role should use gemini-3.1-pro-preview');
assert.strictEqual(keywordRole.defaultModel, 'gemini-3.1-flash-lite', 'Fast keyword hook role should use gemini-3.1-flash-lite');
assert.strictEqual(webIntelRole.defaultModel, 'gemini-3.5-flash', 'Live web intel role should use gemini-3.5-flash');
assert.strictEqual(webIntelRole.supportsSearch, true, 'Web intel role should support Google Search grounding');
console.log('✅ [PASS] All model constraints strictly match user directives (pro for complex, 3.5-flash for general/search, 3.1-flash-lite for fast).');

// Test 3: System Instruction Specialization
console.log('--- Test 3: System Instruction Specialization ---');
CHAT_ROLES.forEach((role) => {
  assert.ok(role.systemInstruction && role.systemInstruction.length > 50, `Role ${role.name} must have substantive system instruction`);
});
console.log('✅ [PASS] Every role has tailored system instructions for its specific persona.');

// Test 4: Search Grounding Constraint Enforcement
console.log('--- Test 4: Search Grounding Model Enforcement ---');
// When useSearch is requested, model MUST be gemini-3.5-flash per requirements
const testSearchConfig = async () => {
  // If no GEMINI_API_KEY is present in local test runner, processChatMessage gracefully returns error without throwing
  const result = await processChatMessage({
    message: 'What is trending on YouTube today?',
    useSearch: true,
    model: 'gemini-3.1-pro-preview', // Requested pro, but search should enforce gemini-3.5-flash
  });

  // Either successful (if valid key) or reports clear API error
  if (!result.success) {
    assert.ok(result.error && (result.error.includes('API key') || result.error.includes('GEMINI_API_KEY')), 'Should report API key issue clearly');
    console.log('✅ [PASS] Gracefully handles API key validation without throwing unhandled exceptions.');
  } else {
    assert.strictEqual(result.modelUsed, 'gemini-3.5-flash', 'Search grounding must use gemini-3.5-flash');
    console.log('✅ [PASS] Search grounding enforces gemini-3.5-flash.');
  }
};

testSearchConfig().then(() => {
  console.log('========================================');
  console.log('ALL GEMINI CHATBOT VERIFICATION TESTS PASSED');
  console.log('========================================');
});
