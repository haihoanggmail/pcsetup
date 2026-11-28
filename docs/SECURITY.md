# Security notes

- Runner only executes WinGet packages identified by a Package ID; it does not run arbitrary downloaded EXE/MSI installers.
- Font installer accepts HTTPS downloads and only extracts `.ttf`, `.otf`, `.ttc` files from ZIP archives. SHA256 verification is supported.
- Catalog administration is client-side and uses a short-lived Fine-grained GitHub token entered by the repository owner. Do not paste a token into a public/shared computer.
- Review package identity and license before enabling any catalog item. A catalog editor can change package IDs and font URLs, so protect repository write access.
- V1 is not a centrally managed endpoint-management product. It does not remotely execute commands, enforce policies, or report device inventory.
