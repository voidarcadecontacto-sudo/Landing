// Menú. ÚNICO lugar donde se escriben los productos y sus precios (pesos, enteros).

export interface Producto {
  nombre: string;
  precio: number;
  /** Lo que trae el plato; sale en letra pequeña bajo el nombre. */
  detalle?: string;
}

export interface Categoria {
  id: string;
  titulo: string;
  productos: Producto[];
  /** Muestra "Solo mayores de 18 años". */
  soloAdultos?: boolean;
}

export const especialidad: Producto = { nombre: 'Bubble Tea Taro con Tapioca', precio: 14000 };

export const cocina: Categoria = {
  id: 'cocina',
  titulo: 'De la cocina',
  productos: [
    { nombre: 'Hamburguesa', precio: 15000 },
    { nombre: 'Perro Caliente', precio: 15000 },
    { nombre: 'Ramen Buldak', precio: 20000 },
    { nombre: 'Picada de Panceta', precio: 30000, detalle: 'Con rellena, papita criolla y ensalada fría' },
  ],
};

/** "Arma tu ramen": todos los toppings valen lo mismo, menos las gyozas. */
export const toppings = {
  precio: 2000,
  precioGyozas: 3000,
  lista: ['Tocino', 'Huevo', 'Queso', 'Champiñones', 'Salchicha', 'Huevos de codorniz', 'Maíz', 'Gyozas'],
};

/** Bebidas, snacks y dulces, en el orden en que salen en la página. */
export const categorias: Categoria[] = [
  {
    id: 'gaseosas',
    titulo: 'Gaseosas',
    productos: [
      { nombre: 'Gaseosa Mini', precio: 2500 },
      { nombre: 'Quatro', precio: 4000 },
      { nombre: 'Sprite', precio: 4000 },
      { nombre: 'CocaCola Grande', precio: 4500 },
      { nombre: 'CocaCola Zero Grande', precio: 4500 },
      { nombre: 'Gaseosa 1 L', precio: 5500 },
    ],
  },
  {
    id: 'energia',
    titulo: 'Energizantes',
    productos: [
      { nombre: 'Speed Lata', precio: 3000 },
      { nombre: 'Amper', precio: 5500 },
      { nombre: 'RedBull', precio: 10000 },
      { nombre: 'Monster', precio: 12000 },
    ],
  },
  {
    id: 'jugos',
    titulo: 'Jugos, tés e hidratación',
    productos: [
      { nombre: 'Agua Grande', precio: 3000 },
      { nombre: 'Mr Tea', precio: 3700 },
      { nombre: 'Jugo Hit', precio: 4000 },
      { nombre: 'Soda Hatsu', precio: 4500 },
      { nombre: 'Té Hatsu 450 ml', precio: 5500 },
      { nombre: 'Gatorade', precio: 5500 },
    ],
  },
  {
    id: 'cervezas',
    titulo: 'Cervezas',
    soloAdultos: true,
    productos: [
      { nombre: 'Cerveza Águila', precio: 4000 },
      { nombre: 'Cerveza Budweiser', precio: 4000 },
      { nombre: 'Cerveza Poker', precio: 4000 },
      { nombre: 'Corona', precio: 5000 },
      { nombre: 'Heineken', precio: 5000 },
    ],
  },
  {
    id: 'papas',
    titulo: 'Papas y paquetes',
    productos: [
      { nombre: 'Choclitos', precio: 2000 },
      { nombre: 'Mini Chips', precio: 2500 },
      { nombre: 'Papa Pollo Margarita', precio: 3000 },
      { nombre: 'Papas Tomate', precio: 3000 },
      { nombre: 'Takis Mini', precio: 3500 },
      { nombre: 'Todo rico', precio: 4000 },
      { nombre: 'Papas Margarita Grandes', precio: 10000 },
    ],
  },
  {
    id: 'dulces',
    titulo: 'Galletas y dulces',
    productos: [
      { nombre: 'Galletas Mamut', precio: 1000 },
      { nombre: 'Galletas', precio: 1500 },
      { nombre: 'Galletas Oreo', precio: 2000 },
      { nombre: 'Gol', precio: 2200 },
      { nombre: 'Ponky Ponke', precio: 2200 },
      { nombre: 'Galletas Chokis', precio: 2500 },
      { nombre: 'Ponky', precio: 2500 },
      { nombre: 'Minigalletas Chocolate', precio: 4000 },
      { nombre: 'Gomitas Nanos', precio: 4500 },
      { nombre: 'Galletas Koala', precio: 10000 },
      { nombre: 'Palitos de Chocolate', precio: 10000 },
      { nombre: 'Pocky', precio: 13000 },
    ],
  },
  {
    id: 'mani',
    titulo: 'Maní',
    productos: [
      { nombre: 'Maní Salado', precio: 3000 },
      { nombre: 'Maní Arándano', precio: 3500 },
      { nombre: 'Maní Dulce', precio: 4000 },
    ],
  },
];
