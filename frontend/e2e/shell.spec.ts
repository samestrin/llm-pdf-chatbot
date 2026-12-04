import { expect, json, test } from './fixtures'
import { SHELL_HEIGHT, SHELL_THEMES, SHELL_WIDTHS, shellDifferences } from './shell-spec'

// AC5 of epic 11 as a measured test (owner, EST-10068): PDF Chat against the shell
// list in shell-spec.ts, the same file PDF OCR and Translate check themselves against.
// Any row that does not hold fails the test, with every difference listed.

const PRESETS = {
  public_demo: true,
  upload_ttl_minutes: 60,
  presets: [
    {
      id: 'openai',
      label: 'OpenAI',
      kind: 'key',
      chat_model: 'gpt-5-nano',
      embedding_model: 'text-embedding-3-small',
    },
    { id: 'demo', label: 'Demo code', kind: 'demo', chat_model: 'gpt-5-nano', embedding_model: null },
  ],
}

for (const theme of SHELL_THEMES) {
  for (const width of SHELL_WIDTHS) {
    test(`shell list: PDF Chat at ${width} px in the ${theme} theme matches every row`, async ({
      page,
      api,
    }) => {
      api.on('GET', '/api/presets', json(PRESETS))
      await page.setViewportSize({ width, height: SHELL_HEIGHT })
      await page.emulateMedia({ colorScheme: theme })
      await page.goto('/')
      await expect(page.getByRole('region', { name: 'Model access' })).toBeVisible()
      await expect(page.getByRole('complementary', { name: 'Documents' })).toBeVisible()

      expect(await shellDifferences(page, width, theme)).toEqual([])
    })
  }
}
