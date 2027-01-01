import { setupServer } from "msw/node";

/** Each test declares the responses it needs; an undeclared request fails the test. */
export const server = setupServer();
export const url = (path: string) => `*/api/v1${path}`;
