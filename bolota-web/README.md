# Bolota web

This React app serves customer chat at `/` and staff tools at `/staff`. See the [project README](../README.md) for Bun setup, staff accounts, and production configuration.

Vite forwards `/api` to `http://127.0.0.1:3000` locally. Set `BOLOTA_API_TARGET` to use a different development API target. To point a build at a separate API origin, set `VITE_API_URL` to its full API base including `/api`.
