/*
 * Configuración compartida entre la interfaz (window) y el Web Worker.
 * Se expone como `self.CMConfig` (en window, self === window).
 */
(function (g) {
  'use strict';

  // Capas DXF: nombre -> color ACI (AutoCAD Color Index) + color hex de referencia para la UI.
  const LAYERS = {
    AUTOPISTAS:       { color: 1,   hex: '#ff3b30', label: 'Autopistas' },
    VIAS_PRINCIPALES: { color: 30,  hex: '#ff8c1a', label: 'Vías principales' },
    VIAS_SECUNDARIAS: { color: 7,   hex: '#e8e8e8', label: 'Calles secundarias' },
    PEATONALES:       { color: 9,   hex: '#a0a0a0', label: 'Senderos / peatonales' },
    VIAS_CONTORNO:    { color: 7,   hex: '#e8e8e8', label: 'Contorno de vías (fusionado)' },
    NOMBRES_CALLES:   { color: 2,   hex: '#ffe600', label: 'Nombres de calles' },
    EDIFICACIONES:    { color: 4,   hex: '#00e5ff', label: 'Edificaciones' },
    AGUA:             { color: 5,   hex: '#2f6bff', label: 'Cuerpos de agua' },
    AGUA_CAUCES:      { color: 150, hex: '#3d9bff', label: 'Ríos y cauces' },
    AREAS_VERDES:     { color: 3,   hex: '#22d34a', label: 'Parques / áreas verdes' },
    MANZANAS:         { color: 40,  hex: '#ffbf00', label: 'Manzanas' },
    USO_SUELO:        { color: 190, hex: '#9b5cff', label: 'Uso de suelo' },
    FERROCARRIL:      { color: 6,   hex: '#ff3df5', label: 'Ferrocarril' },
    LIMITES:          { color: 120, hex: '#00ffbf', label: 'Límites administrativos' },
    MARCO:            { color: 7,   hex: '#e8e8e8', label: 'Marco del área' }
  };

  // Clasificación vial (valores de la etiqueta OSM `highway`).
  const ROAD_CLASSES = {
    highway: {
      label: 'Autopistas', layer: 'AUTOPISTAS', width: 20,
      tags: ['motorway', 'motorway_link', 'trunk', 'trunk_link'],
      desc: 'motorway · trunk'
    },
    major: {
      label: 'Vías principales', layer: 'VIAS_PRINCIPALES', width: 12,
      tags: ['primary', 'primary_link', 'secondary', 'secondary_link', 'tertiary', 'tertiary_link'],
      desc: 'primary · secondary · tertiary'
    },
    minor: {
      label: 'Calles secundarias', layer: 'VIAS_SECUNDARIAS', width: 8,
      tags: ['residential', 'unclassified', 'living_street', 'road'],
      serviceTags: ['service'],
      desc: 'residential · unclassified · living_street'
    },
    path: {
      label: 'Senderos / peatonales', layer: 'PEATONALES', width: 3,
      tags: ['footway', 'path', 'pedestrian', 'cycleway', 'steps', 'track', 'bridleway'],
      desc: 'footway · path · pedestrian · cycleway'
    }
  };
  const ROAD_ORDER = ['highway', 'major', 'minor', 'path'];

  // Interruptores de capas no viales (clave de ajuste -> capa principal).
  const OTHER_TOGGLES = [
    { key: 'names',      layer: 'NOMBRES_CALLES', label: 'Nombres de calles',        desc: 'TEXT orientado según el ángulo de la vía' },
    { key: 'buildings',  layer: 'EDIFICACIONES',  label: 'Edificaciones',            desc: 'Huellas 2D (solo contorno)' },
    { key: 'water',      layer: 'AGUA',           label: 'Agua',                     desc: 'Lagos, embalses, ríos, costa' },
    { key: 'green',      layer: 'AREAS_VERDES',   label: 'Parques / áreas verdes',   desc: 'Parques, jardines, bosques, césped' },
    { key: 'rail',       layer: 'FERROCARRIL',    label: 'Ferrocarril',              desc: 'Tren, metro, tranvía' },
    { key: 'blocks',     layer: 'MANZANAS',       label: 'Manzanas',                 desc: 'place=city_block (si existen en OSM)' },
    { key: 'landuse',    layer: 'USO_SUELO',      label: 'Uso de suelo',             desc: 'Residencial, comercial, industrial' },
    { key: 'boundaries', layer: 'LIMITES',        label: 'Límites administrativos',  desc: 'Municipios, distritos, barrios' },
    { key: 'frame',      layer: 'MARCO',          label: 'Marco del área',           desc: 'Rectángulo del límite de selección' }
  ];

  const DEFAULT_SETTINGS = {
    roads: { highway: true, major: true, minor: true, path: true },
    includeService: true,
    names: true,
    buildings: true,
    water: true,
    green: true,
    rail: true,
    blocks: false,
    landuse: false,
    boundaries: false,
    frame: true,
    roadMode: 'centerline',            // 'centerline' | 'outline'
    widths: { highway: 20, major: 12, minor: 8, path: 3 },
    mergeOutlines: true,
    textHeight: 4,
    origin: 'local',                   // 'local' (0,0 en esquina SO) | 'utm'
    endpoint: 'auto',
    tileSize: 'auto'                   // 'auto' | 'small' | 'large'
  };

  // Servidores públicos de Overpass (gratuitos). Se rotan automáticamente ante errores.
  const OVERPASS_ENDPOINTS = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter'
  ];

  g.CMConfig = {
    LAYERS, ROAD_CLASSES, ROAD_ORDER, OTHER_TOGGLES, DEFAULT_SETTINGS, OVERPASS_ENDPOINTS,
    APP_NAME: 'CADMapper Libre',
    CONCURRENCY: 2,
    MAX_SPLIT_DEPTH: 4
  };
})(self);
