/**
 * Ventana de elección de sede (primera visita), cambio de país sin errores y pie de Ecuador.
 * Parte de un contexto vacío (sin cookie `country`): las demás pruebas ya traen el país elegido desde la configuración.
 */
import { expect, test, type Page } from '@playwright/test';
import { URL_WEB } from '../support/entorno';
import { RUTAS } from '../support/rutas';

test.use({ storageState: { cookies: [], origins: [] } });

const dialogo = (page: Page) => page.getByRole('dialog', { name: '¿Desde dónde nos visitas?' });
const cookiePais = async (page: Page) => (await page.context().cookies(URL_WEB)).find((c) => c.name === 'country')?.value;
/** Tras una interacción, la ventana saldría en ~0,4 s: si no aparece en 1,5 s, es que no sale. */
async function noSale(page: Page, ruta?: string): Promise<void> {
  await page.waitForLoadState('load');
  await page.waitForTimeout(500);
  await page.keyboard.press('Shift');
  await page.waitForTimeout(1500);
  await expect(dialogo(page), ruta).toHaveCount(0);
}

test.describe('Ventana de sede', () => {
  test('primera visita: no pregunta y recuerda el país de la URL (cookie y localStorage)', async ({ page }) => {
    await page.goto(RUTAS.home('co'));
    await noSale(page);
    expect(await cookiePais(page)).toBe('co');
    expect(await page.evaluate(() => localStorage.getItem('izao:sede'))).toBe('co');
  });

  test('primera visita a /ec: se queda en Ecuador sin preguntar', async ({ page }) => {
    await page.goto(RUTAS.home('ec'));
    await noSale(page);
    await expect(page).toHaveURL(/\/ec(\?|$)/);
    expect(await cookiePais(page)).toBe('ec');
  });

  test('el HTML del servidor no trae la ventana (los robots ven el contenido) y no sale en pago ni seguimiento', async ({ page, request }) => {
    const html = await (await request.get(RUTAS.home('co'))).text();
    expect(html).not.toContain('modal-sede');
    expect(html).toContain('<footer');
    for (const ruta of ['/co/pedido/abc', '/co/pagar/abc', '/co/checkout']) {
      await page.goto(ruta);
      await noSale(page, ruta);
    }
  });

  test('ya elegido: no sale, y el botón de la cabecera la abre y Esc la cierra', async ({ page, context }) => {
    await context.addCookies([{ name: 'country', value: 'co', url: URL_WEB }]);
    await page.goto(RUTAS.home('co'));
    await noSale(page);
    const boton = page.getByTestId('boton-sede');
    if (await boton.first().isVisible()) {
      await boton.first().click();
    } else {
      await page.getByRole('button', { name: 'Menú' }).click();
      await page.getByRole('dialog').getByTestId('boton-sede').click();
    }
    const d = dialogo(page);
    await expect(d).toBeVisible();
    await expect(d.getByRole('button', { name: 'Cerrar' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(d).toBeHidden();
  });
});

test.describe('Cambio de país y pie de Ecuador', () => {
  test('cambiar-pais redirige con ruta relativa (detrás de Nginx el host interno no sirve)', async ({ request }) => {
    const r = await request.get('/co/cambiar-pais?a=ec&ruta=%2Fpagina%2Fpolitica-de-envios', { maxRedirects: 0 });
    expect(r.status()).toBe(307);
    expect(r.headers()['location']).toMatch(/^\/ec(\/|$)/);
    expect(r.headers()['set-cookie']).toContain('country=ec');
    const mala = await request.get('/co/cambiar-pais?a=xx', { maxRedirects: 0 });
    expect(mala.headers()['location']).toBe('/');
  });

  test('todos los enlaces del pie de /ec responden bien', async ({ page, request }) => {
    await page.context().addCookies([{ name: 'country', value: 'ec', url: URL_WEB }]);
    await page.goto('/ec');
    const enlaces = await page.locator('footer a[href^="/ec"]').evaluateAll((as) => as.map((a) => a.getAttribute('href')!));
    expect(enlaces.length).toBeGreaterThan(0);
    for (const href of new Set(enlaces)) {
      const r = await request.get(href);
      expect(r.status(), href).toBeLessThan(400);
    }
  });

  test('una política que solo existe en Colombia avisa con calidez en Ecuador, y un enlace inexistente sigue siendo 404', async ({ page, request }) => {
    await page.context().addCookies([{ name: 'country', value: 'ec', url: URL_WEB }]);
    await page.goto('/ec/pagina/solo-colombia');
    await expect(page.getByTestId('pagina-en-preparacion')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Estamos preparando esta información para Ecuador');
    expect((await request.get('/co/pagina/solo-colombia')).status()).toBe(200);
    expect((await request.get('/ec/pagina/no-existe-en-ninguno')).status()).toBe(404);
  });
});

test.describe('Caché de la API del catálogo', () => {
  test('lleva ETag y responde 304 a If-None-Match', async ({ request }) => {
    const url = `${RUTAS.apiCatalogo}?country=co`;
    const a = await request.get(url);
    expect(a.status()).toBe(200);
    const etag = a.headers()['etag'];
    expect(etag).toBeTruthy();
    expect(a.headers()['cache-control']).toContain('max-age=30');
    expect(a.headers()['cache-control']).toContain('stale-while-revalidate');
    const b = await request.get(url, { headers: { 'If-None-Match': etag! } });
    expect(b.status()).toBe(304);
  });
});
