# System Stability & Engineering Directives

## 1. Baseline Preservation
- **Current System is Baseline**: The existing working codebase represents the validated baseline.
- **No Rewrites or Refactoring**: Do NOT refactor, reorganize, or rewrite working modules, endpoints, or data models.
- **Isolated Modules Only**: Any new feature or expansion must reside in dedicated, isolated modules without altering existing battle-tested business logic.

## 2. API & Data Format Compatibility
- **Preserve All Existing APIs**: Endpoints under `/api/discovery/*` must retain their query params, request bodies, and response structures.
- **Preserve Data Structures**: The schemas for `DiscoveryCreatorState`, `DataAuditStats`, checkpoint format (`discovery_checkpoint.json`), worker job payloads (`/api/discovery/next-job`), and reporting interfaces must not be broken or altered in backwards-incompatible ways.
- **Additive Changes Only**: Any schema enhancements must be optional/non-breaking additions.

## 3. Mandatory Verification & Regression Testing
- **Regression Suite Verification**: After any code modification, run `npx tsx test_data_integrity_and_recovery.ts` and ensure 100% of test suites pass (25/25 passing).
- **Type Checking**: Run `npm run lint` (`tsc --noEmit`) to guarantee zero type errors.
- **Production Compilation**: Verify with `npm run build` or `compile_applet`.

## 4. Change Protocol
- If a modification to existing code is strictly necessary:
  1. Clearly articulate the exact reason why the change is required.
  2. Verify backwards compatibility across all client and worker consumers.
  3. Ensure no behavior regression or data loss can occur.
