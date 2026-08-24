import { userInputError } from './errors.js';

const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function assertNonEmpty(value: string, fieldName: string): void {
  if (value.trim().length === 0) {
    throw userInputError(`${fieldName} must not be empty`);
  }
}

export function assertValidSlug(slug: string): void {
  if (!SLUG_PATTERN.test(slug)) {
    throw userInputError(
      `slug "${slug}" is invalid: use lowercase letters, numbers, and single hyphens (e.g. "my-collection")`,
    );
  }
}
