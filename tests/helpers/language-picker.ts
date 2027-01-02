import { expect, type Page } from "@playwright/test";

export function interfaceLanguagePicker(page: Page) {
  return page.locator('button[role="combobox"][aria-labelledby="interface-language-heading"]');
}

export function interfaceLanguageOptions(page: Page) {
  return page.locator('section[aria-labelledby="interface-language-heading"]').getByRole("listbox");
}

export async function chooseInterfaceLanguage(page: Page, code: string) {
  const picker = interfaceLanguagePicker(page);
  await picker.click();
  const options = interfaceLanguageOptions(page);
  await options.locator(`button[role="option"][value="${code}"]`).click();
  await expect(options).toBeHidden();
  await expect(picker).toHaveAttribute("aria-expanded", "false");
  await expect(picker).toHaveAttribute("value", code);
}
