/*
 * The cars people drive about in: a saloon and a 4x4 (carmodels.js), each in
 * a few colours. They drive as the trucks and buses do (trucks.js).
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * Copyright (C) 2026 Sergey Lisitsyn. This program is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { CAR_MODELS } from "./carmodels.js";

/* The colours are the models' first materials, by their names. */
const PAINT = 0, COLOURS = 6, NAMES = ["Munich Saloon", "Solihull Ranger"];

/* Every model in every colour, as the other vehicles' sets are: the saloon's
 * colours, then the 4x4's; and what each is called. */
export const CARS = { ...CAR_MODELS, models: CAR_MODELS.models.flatMap((faces) => paints((c) => faces.map((face) => face[0] === PAINT ? [c, ...face.slice(1)] : face))) };
export const CAR_NAMES = NAMES.flatMap((name) => paints((c) => `${name} in ${CAR_MODELS.names[c]}`));

function paints(make) { return Array.from({ length: COLOURS }, (_, c) => make(c)); }
