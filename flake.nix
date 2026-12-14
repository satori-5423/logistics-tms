{
  description = "Logistics TMS - modular logistics management system";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  };

  outputs = { self, nixpkgs }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" "x86_64-darwin" "aarch64-darwin" ];
      forAllSystems = nixpkgs.lib.genAttrs systems;
    in
    {
      devShells = forAllSystems (system:
        let
          pkgs = import nixpkgs { inherit system; };
          playwright = pkgs.playwright-driver;
        in
        {
          default = pkgs.mkShell {
            name = "logistics-tms";

            packages = with pkgs; [
              nodejs_24
              python3
              postgresql_18
              git
              jq
              curl
              gnumake
              openssl
              playwright.browsers
              k6
            ];

            env = {
              # Playwright browsers come from the nix store, not from npm.
              PLAYWRIGHT_BROWSERS_PATH = "${playwright.browsers}";
              PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = "1";
              DATABASE_URL = "postgres://logistics_app:logistics_dev_pw@127.0.0.1:5432/logistics";
              API_PORT = "18082";
              # Keep shell/build temp files out of the small /tmp tmpfs.
              TMPDIR = "/var/tmp/nix-shell";
              NODE_ENV = "development";
              # The customer portal talks to the API on this address.
              VITE_API_URL = "http://127.0.0.1:18082";
              # Browser tests and manual QA log in repeatedly from loopback.
              # CI and production keep the secure defaults.
              AUTH_LOGIN_IP_LIMIT = "1000";
              AUTH_LOGIN_ACCOUNT_LIMIT = "1000";
              AUTH_REGISTER_LIMIT = "1000";
            };

            shellHook = ''
              mkdir -p /var/tmp/nix-shell
              echo "Logistics TMS dev shell"
              echo "  node   $(node --version)"
              echo "  psql   $(psql --version)"
              echo "  k6     $(k6 version | head -n 1)"
              echo ""
              echo "  npm install        install workspace dependencies"
              echo "  npm run db:migrate apply module migrations"
              echo "  npm run db:seed    load demo data"
              echo "  npm run dev:api    API on :18082"
              echo "  npm run dev:worker outbox worker"
              echo "  npm run dev:admin  admin UI on :18080"
              echo "  npm run dev:customer customer UI on :18081"
              echo "  npm run check      full local gate"
              echo ""
            '';
          };
        });

      formatter = forAllSystems (system:
        let pkgs = import nixpkgs { inherit system; };
        in pkgs.nixfmt-rfc-style);
    };
}
