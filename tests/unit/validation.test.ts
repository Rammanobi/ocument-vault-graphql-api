import { describe, expect, it } from 'bun:test';
import { assertNonEmpty, assertValidSlug } from '../../src/lib/validation.js';

describe('assertNonEmpty', () => {
  it('passes for a non-empty string', () => {
    expect(() => assertNonEmpty('hello', 'title')).not.toThrow();
  });

  it('throws for an empty string', () => {
    expect(() => assertNonEmpty('', 'title')).toThrow('title must not be empty');
  });

  it('throws for a whitespace-only string', () => {
    expect(() => assertNonEmpty('   ', 'content')).toThrow('content must not be empty');
  });
});

describe('assertValidSlug', () => {
  it('accepts a well-formed slug', () => {
    expect(() => assertValidSlug('my-collection-1')).not.toThrow();
  });

  it('accepts a single-word slug', () => {
    expect(() => assertValidSlug('work')).not.toThrow();
  });

  it('rejects uppercase letters', () => {
    expect(() => assertValidSlug('My-Collection')).toThrow(/invalid/);
  });

  it('rejects spaces', () => {
    expect(() => assertValidSlug('my collection')).toThrow(/invalid/);
  });

  it('rejects leading or trailing hyphens', () => {
    expect(() => assertValidSlug('-my-collection')).toThrow(/invalid/);
    expect(() => assertValidSlug('my-collection-')).toThrow(/invalid/);
  });

  it('rejects double hyphens', () => {
    expect(() => assertValidSlug('my--collection')).toThrow(/invalid/);
  });

  it('rejects an empty slug', () => {
    expect(() => assertValidSlug('')).toThrow(/invalid/);
  });
});
