# Security and publication scope

VoltCity Drive Lab is a synthetic, local electric vehicle simulation. It does not connect to real cars, vehicle CAN buses, chargers, cameras, road navigation providers, military systems or emergency systems. Map shapes, places and driving data are original demo content. Supplied reference screenshots were used only for broad layout ideas and are not redistributed. The project uses original branding rather than a vehicle manufacturer's marks or artwork.

`.env` is ignored by Git. The public `.env.example` contains placeholders; set your own `DEMO_PASSWORD`, `DEMO_DEVICE_KEY` and `DJANGO_SECRET_KEY`. Run the demo only on a trusted local machine. Compose binds its frontend to `127.0.0.1` and does not expose Django or the database directly. Browser commands use a session and CSRF token. Device telemetry uses a separate hashed key. The simulated GPS light requires no device location permission.

The Compose configuration runs Django's development server and enables debug mode for local use. It is not a production deployment recipe. Public deployment would require HTTPS, debug off, secure cookie settings, host and origin configuration, rate limiting, secret storage, backups, retention policy, and a security review.
