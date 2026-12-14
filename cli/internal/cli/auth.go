package cli

import (
	"bufio"
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/spf13/cobra"
	"homelab/console/cli/internal/api"
	"homelab/console/cli/internal/auth"
	"homelab/console/cli/internal/config"
	"homelab/console/cli/internal/output"
)

func (a *App) newAuthCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "auth",
		Short: "Authenticate with a deployed Homelab Console Worker",
	}
	cmd.AddCommand(
		a.newAuthLoginCmd(),
		a.newAuthStatusCmd(),
		a.newAuthRefreshCmd(),
		a.newAuthLogoutCmd(),
	)
	return cmd
}

func (a *App) newAuthLoginCmd() *cobra.Command {
	var (
		noBrowser   bool
		token       string
		code        string
		callbackURL string
		verifier    string
		state       string
	)
	cmd := &cobra.Command{
		Use:         "login",
		Short:       "Sign in to Homelab Console using PKCE browser authorization or a Bearer token",
		Annotations: map[string]string{"mutating": "true"},
		RunE: func(cmd *cobra.Command, _ []string) error {
			rt, cfg, err := a.runtimeConfig()
			if err != nil {
				return err
			}
			if rt.ConsoleURL == "" {
				return output.UsageError(
					"consoleUrlRequired",
					"Console URL is required to sign in.",
					"Pass --console https://<your-console> or set HOMELAB_CONSOLE_URL.",
					nil,
				)
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()

			store := auth.NewStore(rt.ConfigDir)
			var cred auth.Credential

			switch {
			case token != "":
				// Direct non-interactive token registration (ideal for CI/agents).
				client := api.NewClient(rt.ConsoleURL, token, "", Version)
				sess, _, err := client.GetSession(ctx)
				if err != nil {
					return err
				}
				if sess.Login == nil || *sess.Login == "" {
					return output.AuthError("invalidToken", "The supplied CLI token is invalid or expired.", "Run `homelab auth login --console <url>` to obtain a fresh token.")
				}
				cred = auth.Credential{
					ConsoleURL: rt.ConsoleURL,
					Token:      token,
					Login:      *sess.Login,
					ExpiresAt:  sess.ExpiresAt,
				}
			case callbackURL != "":
				parsed, parseErr := url.Parse(strings.TrimSpace(callbackURL))
				if parseErr != nil {
					return output.UsageError("invalidCallbackUrl", parseErr.Error(), "", nil)
				}
				cbCode := parsed.Query().Get("code")
				cbState := parsed.Query().Get("state")
				if cbCode == "" || cbState == "" || verifier == "" {
					return output.UsageError("pkceParamsRequired", "--callback-url requires a callback URL containing code & state plus --verifier.", "", nil)
				}
				client := api.NewClient(rt.ConsoleURL, "", "", Version)
				issued, _, err := client.ExchangeCLIToken(ctx, cbCode, verifier, cbState)
				if err != nil {
					return err
				}
				cred = auth.Credential{
					ConsoleURL: rt.ConsoleURL,
					Token:      issued.Token,
					Login:      issued.Login,
					ExpiresAt:  issued.ExpiresAt,
				}
			case code != "":
				if verifier == "" || state == "" {
					return output.UsageError("pkceParamsRequired", "--code requires --verifier and --state from the initial --no-browser login command.", "", nil)
				}
				client := api.NewClient(rt.ConsoleURL, "", "", Version)
				issued, _, err := client.ExchangeCLIToken(ctx, code, verifier, state)
				if err != nil {
					return err
				}
				cred = auth.Credential{
					ConsoleURL: rt.ConsoleURL,
					Token:      issued.Token,
					Login:      issued.Login,
					ExpiresAt:  issued.ExpiresAt,
				}
			default:
				pkce, err := auth.NewPKCE()
				if err != nil {
					return err
				}
				var authCode string
				if noBrowser {
					authURL, err := auth.AuthorizeURL(rt.ConsoleURL, pkce, 0)
					if err != nil {
						return output.UsageError("invalidConsoleUrl", err.Error(), "", nil)
					}
					if !a.Printer.Interactive {
						// Non-TTY agent/headless mode: emit instructions cleanly and exit 0 with next command.
						data := map[string]any{
							"status":       "authorization_required",
							"authorizeUrl": authURL,
							"state":        pkce.State,
							"verifier":     pkce.Verifier,
						}
						return a.Printer.Result(
							data,
							nil,
							nil,
							authURL,
							output.NextAction{
								Command:     fmt.Sprintf("homelab auth login --console %s --code <ONE_TIME_CODE> --verifier %s --state %s", rt.ConsoleURL, pkce.Verifier, pkce.State),
								Description: "Complete CLI login after approving in the browser",
							},
						)
					}
					a.Printer.Log("Open this URL in a browser to authorize Homelab CLI:\n  %s\n", authURL)
					a.Printer.Log("Paste the one-time authorization code (or full callback URL) and press Enter:")
					reader := bufio.NewReader(a.In)
					line, err := reader.ReadString('\n')
					if err != nil && len(strings.TrimSpace(line)) == 0 {
						return fmt.Errorf("read authorization code: %w", err)
					}
					authCode = strings.TrimSpace(line)
					if strings.HasPrefix(authCode, "http://") || strings.HasPrefix(authCode, "https://") {
						if parsed, pErr := url.Parse(authCode); pErr == nil && parsed.Query().Get("code") != "" {
							authCode = parsed.Query().Get("code")
						}
					}
				} else {
					loopback, err := auth.StartLoopback(pkce.State)
					if err != nil {
						return err
					}
					authURL, err := auth.AuthorizeURL(rt.ConsoleURL, pkce, loopback.Port)
					if err != nil {
						loopback.Close()
						return output.UsageError("invalidConsoleUrl", err.Error(), "", nil)
					}
					a.Printer.Log("Opening browser for Homelab Console authorization...")
					a.Printer.Log("If the browser does not open, visit:\n  %s", authURL)
					_ = auth.OpenBrowser(authURL)

					waitCtx, waitCancel := cmd.Context(), func() {}
					if waitCtx == nil {
						waitCtx, waitCancel = a.commandContext(cmd)
					} else {
						waitCtx, waitCancel = a.commandContext(cmd)
					}
					defer waitCancel()
					authCode, err = loopback.Wait(waitCtx)
					if err != nil {
						return output.TimeoutError("did not receive CLI authorization callback before timeout")
					}
				}
				client := api.NewClient(rt.ConsoleURL, "", "", Version)
				issued, _, err := client.ExchangeCLIToken(ctx, authCode, pkce.Verifier, pkce.State)
				if err != nil {
					return err
				}
				cred = auth.Credential{
					ConsoleURL: rt.ConsoleURL,
					Token:      issued.Token,
					Login:      issued.Login,
					ExpiresAt:  issued.ExpiresAt,
				}
			}

			if err := store.Put(rt.Profile, cred); err != nil {
				return err
			}
			profile := cfg.Profiles[rt.Profile]
			profile.ConsoleURL = rt.ConsoleURL
			profile.Login = cred.Login
			if rt.Project != "" {
				profile.Project = rt.Project
			}
			cfg.Profiles[rt.Profile] = profile
			cfg.ActiveProfile = rt.Profile
			if err := config.Save(rt.ConfigDir, cfg); err != nil {
				return err
			}

			data := map[string]any{
				"profile":    rt.Profile,
				"consoleUrl": rt.ConsoleURL,
				"login":      cred.Login,
				"expiresAt":  cred.ExpiresAt,
				"project":    profile.Project,
			}
			plain := fmt.Sprintf("Signed in as %s on %s (profile: %s)", cred.Login, rt.ConsoleURL, rt.Profile)
			return a.Printer.Result(
				data,
				&output.Meta{Project: profile.Project},
				nil,
				plain,
				output.NextAction{Command: "homelab project use <owner/repo>", Description: "Select your private homelab repository"},
			)
		},
	}
	cmd.Flags().BoolVar(&noBrowser, "no-browser", false, "Do not open a local browser or loopback server; use copy-paste code flow")
	cmd.Flags().StringVar(&token, "token", "", "Store and verify an existing CLI Bearer token non-interactively")
	cmd.Flags().StringVar(&code, "code", "", "One-time authorization code from the browser")
	cmd.Flags().StringVar(&callbackURL, "callback-url", "", "Full http://127.0.0.1:<port>/callback?code=...&state=... URL copied from another machine")
	cmd.Flags().StringVar(&verifier, "verifier", "", "PKCE verifier paired with --code or --callback-url")
	cmd.Flags().StringVar(&state, "state", "", "OAuth state paired with --code")
	return cmd
}

func (a *App) newAuthStatusCmd() *cobra.Command {
	var verify bool
	cmd := &cobra.Command{
		Use:   "status",
		Short: "Show current authentication and profile status",
		RunE: func(cmd *cobra.Command, _ []string) error {
			rt, _, err := a.runtimeConfig()
			if err != nil {
				return err
			}
			store := auth.NewStore(rt.ConfigDir)
			cred, hasCred, err := store.Get(rt.Profile)
			if err != nil {
				return err
			}
			consoleURL := rt.ConsoleURL
			if consoleURL == "" && hasCred {
				consoleURL = cred.ConsoleURL
			}
			tokenSource := "none"
			token := rt.Token
			if token != "" {
				tokenSource = "env"
			} else if hasCred && cred.Token != "" {
				token = cred.Token
				tokenSource = "file"
			}
			status := map[string]any{
				"profile":       rt.Profile,
				"consoleUrl":    consoleURL,
				"project":       rt.Project,
				"authenticated": token != "" && !cred.IsExpired(time.Now()),
				"tokenSource":   tokenSource,
				"login":         cred.Login,
				"expiresAt":     cred.ExpiresAt,
				"expired":       hasCred && cred.IsExpired(time.Now()),
			}
			var meta *output.Meta
			if verify && token != "" && consoleURL != "" {
				ctx, cancel := a.commandContext(cmd)
				defer cancel()
				client := api.NewClient(consoleURL, token, rt.Project, Version)
				sess, respMeta, err := client.GetSession(ctx)
				if err != nil {
					return err
				}
				status["verified"] = sess.Login != nil && *sess.Login != ""
				if sess.Login != nil {
					status["login"] = *sess.Login
				}
				if sess.ExpiresAt != "" {
					status["expiresAt"] = sess.ExpiresAt
				}
				meta = &output.Meta{Project: rt.Project, RequestID: respMeta.RequestID}
			}
			rows := [][]string{
				{"Profile", rt.Profile},
				{"Console", consoleURL},
				{"Project", rt.Project},
				{"Login", fmt.Sprint(status["login"])},
				{"Authenticated", fmt.Sprint(status["authenticated"])},
				{"Token Source", tokenSource},
				{"Expires At", fmt.Sprint(status["expiresAt"])},
			}
			return a.Printer.Result(status, meta, &output.TableData{Headers: []string{"FIELD", "VALUE"}, Rows: rows}, "")
		},
	}
	cmd.Flags().BoolVar(&verify, "verify", true, "Verify the token live against /api/session")
	return cmd
}

func (a *App) newAuthRefreshCmd() *cobra.Command {
	return &cobra.Command{
		Use:         "refresh",
		Short:       "Refresh the stored CLI session token using its encrypted GitHub refresh token",
		Annotations: map[string]string{"mutating": "true"},
		RunE: func(cmd *cobra.Command, _ []string) error {
			client, rt, err := a.resolveClient(true, false)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			issued, meta, err := client.RefreshCLIToken(ctx)
			if err != nil {
				return err
			}
			store := auth.NewStore(rt.ConfigDir)
			if err := store.Put(rt.Profile, auth.Credential{
				ConsoleURL: rt.ConsoleURL,
				Token:      issued.Token,
				Login:      issued.Login,
				ExpiresAt:  issued.ExpiresAt,
			}); err != nil {
				return err
			}
			return a.Printer.Result(
				map[string]any{
					"profile":         rt.Profile,
					"login":           issued.Login,
					"expiresAt":       issued.ExpiresAt,
					"accessExpiresAt": issued.AccessExpiresAt,
					"refreshed":       issued.Refreshed,
				},
				&output.Meta{Project: rt.Project, RequestID: meta.RequestID},
				nil,
				fmt.Sprintf("CLI session refreshed for %s (expires %s).", issued.Login, issued.ExpiresAt),
			)
		},
	}
}

func (a *App) newAuthLogoutCmd() *cobra.Command {
	return &cobra.Command{
		Use:         "logout",
		Short:       "Remove stored CLI credentials for the active profile",
		Annotations: map[string]string{"mutating": "true"},
		RunE: func(_ *cobra.Command, _ []string) error {
			rt, _, err := a.runtimeConfig()
			if err != nil {
				return err
			}
			if err := auth.NewStore(rt.ConfigDir).Delete(rt.Profile); err != nil {
				return err
			}
			return a.Printer.Result(
				map[string]any{"profile": rt.Profile, "loggedOut": true},
				nil,
				nil,
				fmt.Sprintf("Removed stored credentials for profile %q.", rt.Profile),
			)
		},
	}
}
