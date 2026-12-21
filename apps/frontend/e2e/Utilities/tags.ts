import { TAGS as BaseTags } from '@tkottke90/playwrite-test-runner';

export const TAGS = {
  ...BaseTags,

  /**
   * Screenshot tests are NOT used for verifying functionality.  The are helpers
   * for building out documentation or displaying a specific state.  These are primarily
   * used for generating screenshots for PRs and Documentation
   *
   * They should NOT Be run as part of a CICD Validation
   */
  screenshots: '@screenshots',
} as const;
