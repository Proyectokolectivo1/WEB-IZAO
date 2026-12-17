import { describe, expect, it } from 'vitest';
import { articuloFeed, csvFeed, precioMeta, varianteParaFeed, type FilaFeedDb } from './feed-meta';

const O = { sitio: 'https://izaoperfumeria.com', nombreTienda: 'Izao Perfumería' };

function fila(sobre: Partial<FilaFeedDb> = {}): FilaFeedDb {
  return {
    variant_id: 'v-1',
    product_id: 'p-1',
    sku: 'ARMAF-SET-X4',
    slug: 'set-armaf-x-4',
    name: 'Set "armaf" x 4',
    variant_count: 1,
    size: null,
    description: '<p>Dos perfumes para caballero,\ny dos para dama.</p>',
    price: 179900,
    compare_at_price: null,
    in_stock: true,
    image: null,
    img_primary: { media_id: 'm-1' },
    ...sobre,
  };
}

describe('feed de Meta (D-077)', () => {
  it('precio en el formato de Meta por país', () => {
    expect(precioMeta(179900, 'co')).toBe('179900 COP');
    expect(precioMeta(1250, 'ec')).toBe('12.50 USD');
  });

  it('el id es el mismo content_id de los eventos y la marca es la tienda', () => {
    const a = articuloFeed(fila(), 'co', O)!;
    expect(a).toMatchObject({
      id: 'ARMAF-SET-X4',
      item_group_id: 'p-1',
      availability: 'in stock',
      condition: 'new',
      price: '179900 COP',
      sale_price: '',
      link: 'https://izaoperfumeria.com/co/perfume/set-armaf-x-4',
      image_link: 'https://izaoperfumeria.com/feed-meta/imagen/m-1.jpg',
      brand: 'Izao Perfumería',
    });
    expect(a.description).toBe('Dos perfumes para caballero, y dos para dama.');
    expect(articuloFeed(fila({ sku: null }), 'co', O)!.id).toBe('v-1');
  });

  it('oferta: price es el precio antes y sale_price el actual; sin stock; tamaño en el título si hay varios', () => {
    const a = articuloFeed(fila({ compare_at_price: 250000, in_stock: false, variant_count: 2, size: '100 ml', image: { media_id: 'm-2' } }), 'co', O)!;
    expect(a.price).toBe('250000 COP');
    expect(a.sale_price).toBe('179900 COP');
    expect(a.availability).toBe('out of stock');
    expect(a.title).toBe('Set "armaf" x 4 100 ml');
    expect(a.size).toBe('100 ml');
    expect(a.image_link).toContain('/m-2.jpg');
  });

  it('sin imagen no se envía; sin descripción usa una distinta del título', () => {
    expect(articuloFeed(fila({ img_primary: null }), 'co', O)).toBeNull();
    expect(articuloFeed(fila({ description: null }), 'co', O)!.description).toBe('Set "armaf" x 4 · Izao Perfumería');
  });

  it('CSV con cabecera y comillas escapadas', () => {
    const csv = csvFeed([articuloFeed(fila(), 'co', O)!]);
    const [cabecera, linea] = csv.trimEnd().split('\n');
    expect(cabecera).toBe('id,item_group_id,title,description,availability,condition,price,sale_price,link,image_link,brand,size');
    expect(linea).toContain('"Set ""armaf"" x 4"');
  });

  it('elige la variante de imagen de ~1200 px', () => {
    expect(varianteParaFeed({ 400: 'product/a-400.webp', 1200: 'product/a-1200.webp', 1600: 'product/a-1600.webp' })).toBe('product/a-1200.webp');
    expect(varianteParaFeed({ 400: 'product/a-400.webp', 800: 'product/a-800.webp' })).toBe('product/a-800.webp');
    expect(varianteParaFeed(null)).toBeNull();
  });
});
