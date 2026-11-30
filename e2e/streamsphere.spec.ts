import { test, expect } from '@playwright/test';

test('StreamSphere end-to-end discovery and playback flow', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Subscriber & Operator Sign-In')).toBeVisible();
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page.getByText('Devon Brooks')).toBeVisible();
  await page.getByRole('button', { name: /Watch Now/i }).first().click();
  await expect(page.getByText(/Screening Stage:/i)).toBeVisible();
});
