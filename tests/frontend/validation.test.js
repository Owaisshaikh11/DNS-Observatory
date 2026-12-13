/**
 * Characterization fixtures for app/src/utils/validation.ts
 * (getValidationErrors; converted from validation.js in Phase 5,
 * #24), pinned against unconverted behavior (#14 Q32).
 */
import { describe, it, expect } from 'vitest';

import { getValidationErrors } from '../../app/src/utils/validation';

describe('getValidationErrors', () => {
  it('returns no errors for empty input and for valid domains', () => {
    expect(getValidationErrors('')).toEqual([]);
    expect(getValidationErrors(null)).toEqual([]);
    expect(getValidationErrors(undefined)).toEqual([]);
    expect(getValidationErrors('google.com')).toEqual([]);
    expect(getValidationErrors('sub-domain.example.co.uk')).toEqual([]);
  });

  it('rejects spaces and disallowed characters', () => {
    expect(getValidationErrors('goo gle.com')).toContain('Spaces are not allowed');
    expect(getValidationErrors('google!.com')).toContain(
      "Only alphanumeric characters, '-', '_', and '.' are allowed"
    );
  });

  it('requires a dot + TLD of at least 2 alphanumeric characters', () => {
    expect(getValidationErrors('localhost')).toContain(
      'Must include a dot followed by an extension (e.g. .com)'
    );
    expect(getValidationErrors('google.c')).toContain(
      'Domain extension (TLD) must be at least 2 characters long'
    );
    expect(getValidationErrors('google.c-m')).toContain(
      'Domain extension must be alphanumeric'
    );
  });

  it('rejects hyphen-edged segments, empty labels and over-long input', () => {
    expect(getValidationErrors('-google.com')).toContain('Segments cannot start or end with a hyphen');
    expect(getValidationErrors('google-.com')).toContain('Segments cannot start or end with a hyphen');
    expect(getValidationErrors('google..com')).toContain(
      'Consecutive dots or empty labels are not allowed'
    );
    expect(getValidationErrors(`${'a'.repeat(64)}.com`)).toContain(
      'Domain segment cannot exceed 63 characters'
    );
    expect(getValidationErrors(`${'a'.repeat(251)}.com`)).toContain(
      'Total domain name length cannot exceed 253 characters'
    );
  });
});
