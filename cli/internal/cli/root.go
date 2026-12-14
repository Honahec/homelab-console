package cli

import (
	"context"
	"fmt"
	"io"
	"os"
	"strings"
	"time"

	"github.com/spf13/cobra"
	"homelab/console/cli/internal/api"
	"homelab/console/cli/internal/auth"
	"homelab/console/cli/internal/config"
	"homelab/console/cli/internal/output"
)

// Version metadata injected via ldflags at build time.
var (
	Version = "dev"
	Commit  = "none"
	Date    = "unknown"
)

type App struct {
	Out         io.Writer
	Err         io.Writer
	In          io.Reader
	ConfigDir   string
	Profile     string
	ConsoleURL  string
	Project     string
	OutputFmt   string
	JSONOut     bool
	Fields      []string
	Quiet       bool
	Timeout     time.Duration
	Printer     *output.Printer
	Root        *cobra.Command
}

func NewApp(in io.Reader, out, errOut io.Writer) *App {
	app := &App{
		In:      in,
		Out:     out,
		Err:     errOut,
		Timeout: 10 * time.Minute,
	}
	root := &cobra.Command{
		Use:           "homelab",
		Short:         "Agent-friendly CLI for Homelab Console",
		Long:          "Manage Homelab Console servers, CUE configurations, pull requests, deployments, and encrypted host environments.",
		SilenceUsage:  true,
		SilenceErrors: true,
		PersistentPreRunE: func(cmd *cobra.Command, _ []string) error {
			reqFmt := app.OutputFmt
			if app.JSONOut {
				reqFmt = string(output.FormatJSON)
			}
			format, isTTY, err := output.ResolveFormat(reqFmt, app.Out)
			if err != nil {
				return err
			}
			app.Printer = &output.Printer{
				Out:         app.Out,
				Err:         app.Err,
				Format:      format,
				Fields:      app.Fields,
				Quiet:       app.Quiet,
				Interactive: isTTY,
			}
			return nil
		},
	}

	pf := root.PersistentFlags()
	pf.StringVar(&app.ConsoleURL, "console", "", "Homelab Console base URL (env: HOMELAB_CONSOLE_URL)")
	pf.StringVar(&app.Project, "project", "", "Target private repository owner/repo or ID (env: HOMELAB_PROJECT)")
	pf.StringVar(&app.Profile, "profile", "", "Named profile (env: HOMELAB_PROFILE)")
	pf.StringVarP(&app.OutputFmt, "output", "o", "auto", "Output format: auto, json, yaml, table, plain (env: HOMELAB_OUTPUT)")
	pf.BoolVar(&app.JSONOut, "json", false, "Shorthand for --output json")
	pf.StringSliceVar(&app.Fields, "fields", nil, "Comma-separated dot paths to project from structured output")
	pf.BoolVarP(&app.Quiet, "quiet", "q", false, "Suppress diagnostic progress logs on stderr")
	pf.DurationVar(&app.Timeout, "timeout", 10*time.Minute, "Command timeout (applies to --wait operations)")

	app.Root = root
	root.AddCommand(
		app.newAuthCmd(),
		app.newProjectCmd(),
		app.newConfigCmd(),
		app.newServiceCmd(),
		app.newChangeCmd(),
		app.newDeployCmd(),
		app.newHostCmd(),
		app.newEnvCmd(),
		app.newImageCmd(),
		app.newStarterCmd(),
		app.newConsoleCmd(),
		app.newOpsCmd(),
		app.newDescribeCmd(),
		app.newAgentCmd(),
		app.newMCPCmd(),
		app.newVersionCmd(),
	)
	return app
}

// Execute runs the CLI with the given arguments and returns a semantic exit code.
func (a *App) Execute(args []string) int {
	a.Root.SetArgs(args)
	a.Root.SetOut(a.Out)
	a.Root.SetErr(a.Err)
	a.Root.SetIn(a.In)

	err := a.Root.Execute()
	if err == nil {
		return output.ExitOK
	}
	if a.Printer == nil {
		format, isTTY, _ := output.ResolveFormat(a.OutputFmt, a.Out)
		if format == "" {
			format = output.FormatJSON
		}
		a.Printer = &output.Printer{Out: a.Out, Err: a.Err, Format: format, Interactive: isTTY}
	}
	// Map Cobra flag/arg errors cleanly to ExitUsage (code 2).
	if _, ok := err.(*output.CLIError); !ok {
		msg := err.Error()
		if strings.Contains(msg, "unknown flag") ||
			strings.Contains(msg, "unknown command") ||
			strings.Contains(msg, "required flag") ||
			strings.Contains(msg, "accepts ") ||
			strings.Contains(msg, "requires at least") {
			err = output.UsageError("invalidArguments", msg, "Run `homelab describe` or `--help` to inspect valid flags and arguments.", nil)
		}
	}
	return a.Printer.PrintError(err)
}

func (a *App) configDir() (string, error) {
	if a.ConfigDir != "" {
		return a.ConfigDir, nil
	}
	return config.Dir()
}

func (a *App) runtimeConfig() (*config.Runtime, *config.File, error) {
	dir, err := a.configDir()
	if err != nil {
		return nil, nil, err
	}
	return config.Resolve(dir, a.Profile, a.ConsoleURL, a.Project, "")
}

func (a *App) resolveClient(requireAuth, requireProject bool) (*api.Client, *config.Runtime, error) {
	rt, _, err := a.runtimeConfig()
	if err != nil {
		return nil, nil, err
	}
	store := auth.NewStore(rt.ConfigDir)
	cred, hasCred, err := store.Get(rt.Profile)
	if err != nil {
		return nil, nil, err
	}
	if rt.ConsoleURL == "" && hasCred {
		rt.ConsoleURL = config.NormalizeConsoleURL(cred.ConsoleURL)
	}
	if rt.Token == "" && hasCred {
		if cred.IsExpired(time.Now()) {
			if requireAuth {
				return nil, nil, output.AuthError(
					"sessionExpired",
					fmt.Sprintf("Stored CLI session for %s expired at %s.", cred.Login, cred.ExpiresAt),
					"Run `homelab auth login` to refresh your session.",
				)
			}
		} else {
			rt.Token = cred.Token
			if rt.Login == "" {
				rt.Login = cred.Login
			}
		}
	}
	if rt.ConsoleURL == "" {
		return nil, nil, output.UsageError(
			"consoleUrlRequired",
			"Homelab Console URL is not configured.",
			"Run `homelab auth login --console https://<your-console>` or set HOMELAB_CONSOLE_URL.",
			nil,
		)
	}
	if requireAuth && rt.Token == "" {
		return nil, nil, output.AuthError(
			"signInRequired",
			"Not signed in to Homelab Console.",
			"Run `homelab auth login --console <url>` or set HOMELAB_TOKEN.",
		)
	}
	if requireProject && rt.Project == "" {
		return nil, nil, output.UsageError(
			"projectRequired",
			"No target private repository selected.",
			"Pass --project owner/repo, set HOMELAB_PROJECT, or run `homelab project use owner/repo`.",
			nil,
		)
	}
	client := api.NewClient(rt.ConsoleURL, rt.Token, rt.Project, Version)
	// Persist transparently refreshed tokens from the Worker whenever using stored credentials.
	if hasCred && os.Getenv("HOMELAB_TOKEN") == "" {
		profileName := rt.Profile
		currentCred := cred
		client.OnTokenRefresh = func(newToken, newExpiresAt string) {
			currentCred.Token = newToken
			if newExpiresAt != "" {
				currentCred.ExpiresAt = newExpiresAt
			}
			_ = store.Put(profileName, currentCred)
		}
	}
	return client, rt, nil
}

func (a *App) commandContext(cmd *cobra.Command) (context.Context, context.CancelFunc) {
	base := cmd.Context()
	if base == nil {
		base = context.Background()
	}
	if a.Timeout > 0 {
		return context.WithTimeout(base, a.Timeout)
	}
	return context.WithCancel(base)
}

func (a *App) requireYes(yes bool, action string) error {
	if yes {
		return nil
	}
	return output.UsageError(
		"confirmationRequired",
		fmt.Sprintf("%s is destructive and requires explicit confirmation.", action),
		"Pass --yes to confirm execution.",
		nil,
	)
}

func readSecretInput(value, filePath, envName string, fromStdin bool, stdin io.Reader, fieldName string) (string, error) {
	sources := 0
	if value != "" {
		sources++
	}
	if filePath != "" {
		sources++
	}
	if envName != "" {
		sources++
	}
	if fromStdin {
		sources++
	}
	if sources == 0 {
		return "", output.UsageError(
			"secretInputRequired",
			fmt.Sprintf("%s value is required.", fieldName),
			"Provide via --value-stdin, --value-file <path>, --from-env <VAR>, or --value.",
			nil,
		)
	}
	if sources > 1 {
		return "", output.UsageError(
			"multipleSecretSources",
			fmt.Sprintf("provide only one source for %s.", fieldName),
			"Choose one of --value-stdin, --value-file, --from-env, or --value.",
			nil,
		)
	}
	switch {
	case filePath != "":
		data, err := os.ReadFile(filePath)
		if err != nil {
			return "", output.UsageError("fileReadFailed", fmt.Sprintf("read %s: %v", filePath, err), "", nil)
		}
		return strings.TrimRight(string(data), "\r\n"), nil
	case envName != "":
		v, ok := os.LookupEnv(envName)
		if !ok {
			return "", output.UsageError("envVarMissing", fmt.Sprintf("environment variable %q is not set", envName), "", nil)
		}
		return v, nil
	case fromStdin:
		data, err := io.ReadAll(io.LimitReader(stdin, 64*1024))
		if err != nil {
			return "", fmt.Errorf("read stdin: %w", err)
		}
		return strings.TrimRight(string(data), "\r\n"), nil
	default:
		return value, nil
	}
}
