# Certificate QR regression dependencies

- `jsQR-1.4.0.js` is the unmodified jsQR 1.4.0 browser distribution (Apache-2.0), used only by test fixtures; it is not published to the HR portal. SHA-256: bc40c8a15196236b2314db0856f72ca0b49980cd5413b8c852a7349f5fee0859.
- The HR portal uses qrcode-generator 1.4.4 (MIT), vendored in `portal/vendor/`. SHA-256: 18ae399f81182bc9de916e9c77b195df20cc58d6f2d55a62b085a299f1bf1780.
- Both are obtained from their published npm package distributions. License texts accompany the files.
