package output

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"text/tabwriter"

	"go.yaml.in/yaml/v3"
	"golang.org/x/term"
)

type Format string

const (
	FormatAuto  Format = "auto"
	FormatJSON  Format = "json"
	FormatYAML  Format = "yaml"
	FormatTable Format = "table"
	FormatPlain Format = "plain"
)

type Meta struct {
	Project   string `json:"project,omitempty" yaml:"project,omitempty"`
	Revision  string `json:"revision,omitempty" yaml:"revision,omitempty"`
	RequestID string `json:"requestId,omitempty" yaml:"requestId,omitempty"`
}

type Envelope struct {
	OK          bool         `json:"ok" yaml:"ok"`
	Data        any          `json:"data,omitempty" yaml:"data,omitempty"`
	Error       *ErrorDetail `json:"error,omitempty" yaml:"error,omitempty"`
	Meta        *Meta        `json:"meta,omitempty" yaml:"meta,omitempty"`
	NextActions []NextAction `json:"nextActions,omitempty" yaml:"nextActions,omitempty"`
}

// TableData defines a human-readable tabular view for a command result.
type TableData struct {
	Headers []string
	Rows    [][]string
	Empty   string
}

type Printer struct {
	Out         io.Writer
	Err         io.Writer
	Format      Format
	Fields      []string
	Quiet       bool
	Interactive bool
}

// ResolveFormat resolves explicit format, env var, and TTY auto-detection.
// Non-TTY stdout defaults to JSON so agents and pipelines always get structured output.
func ResolveFormat(requested string, out io.Writer) (Format, bool, error) {
	isTTY := false
	if f, ok := out.(*os.File); ok {
		isTTY = term.IsTerminal(int(f.Fd()))
	}
	raw := strings.ToLower(strings.TrimSpace(requested))
	if raw == "" || raw == string(FormatAuto) {
		raw = strings.ToLower(strings.TrimSpace(os.Getenv("HOMELAB_OUTPUT")))
	}
	if raw == "" || raw == string(FormatAuto) {
		ci := strings.ToLower(strings.TrimSpace(os.Getenv("CI")))
		if !isTTY || ci == "true" || ci == "1" {
			return FormatJSON, isTTY, nil
		}
		return FormatTable, true, nil
	}
	switch Format(raw) {
	case FormatJSON, FormatYAML, FormatTable, FormatPlain:
		return Format(raw), isTTY, nil
	default:
		return "", isTTY, UsageError(
			"invalidOutputFormat",
			fmt.Sprintf("unsupported output format %q", raw),
			"Choose one of: auto, json, yaml, table, plain",
			nil,
		)
	}
}

func (p *Printer) IsStructured() bool {
	return p.Format == FormatJSON || p.Format == FormatYAML
}

// Log writes diagnostic/progress messages strictly to stderr so stdout stays pure.
func (p *Printer) Log(format string, args ...any) {
	if p.Quiet || p.Err == nil {
		return
	}
	_, _ = fmt.Fprintf(p.Err, format+"\n", args...)
}

// StreamEvent writes a single NDJSON progress event (for --wait --stream).
func (p *Printer) StreamEvent(event any) error {
	if p.Format == FormatJSON {
		enc := json.NewEncoder(p.Out)
		enc.SetEscapeHTML(false)
		return enc.Encode(event)
	}
	data, err := json.Marshal(event)
	if err != nil {
		return err
	}
	p.Log("%s", string(data))
	return nil
}

// Result prints a successful command result.
func (p *Printer) Result(data any, meta *Meta, table *TableData, plain string, next ...NextAction) error {
	projected := data
	if len(p.Fields) > 0 {
		var err error
		projected, err = SelectFields(data, p.Fields)
		if err != nil {
			return err
		}
	}
	switch p.Format {
	case FormatJSON:
		env := Envelope{
			OK:          true,
			Data:        projected,
			Meta:        meta,
			NextActions: next,
		}
		enc := json.NewEncoder(p.Out)
		enc.SetIndent("", "  ")
		enc.SetEscapeHTML(false)
		return enc.Encode(env)
	case FormatYAML:
		env := Envelope{
			OK:          true,
			Data:        projected,
			Meta:        meta,
			NextActions: next,
		}
		raw, err := yaml.Marshal(env)
		if err != nil {
			return err
		}
		_, err = p.Out.Write(raw)
		return err
	case FormatPlain:
		if plain != "" {
			if !strings.HasSuffix(plain, "\n") {
				plain += "\n"
			}
			_, err := io.WriteString(p.Out, plain)
			return err
		}
		if table != nil {
			for _, row := range table.Rows {
				if _, err := io.WriteString(p.Out, strings.Join(row, "\t")+"\n"); err != nil {
					return err
				}
			}
			return nil
		}
		return p.writeCompactJSON(projected)
	default: // FormatTable
		if len(p.Fields) > 0 || (table == nil && plain == "") {
			return p.writePrettyJSON(projected)
		}
		if table != nil {
			if len(table.Rows) == 0 {
				msg := table.Empty
				if msg == "" {
					msg = "No results."
				}
				_, err := fmt.Fprintln(p.Out, msg)
				return err
			}
			tw := tabwriter.NewWriter(p.Out, 0, 4, 2, ' ', 0)
			if len(table.Headers) > 0 {
				_, _ = fmt.Fprintln(tw, strings.Join(table.Headers, "\t"))
			}
			for _, row := range table.Rows {
				_, _ = fmt.Fprintln(tw, strings.Join(row, "\t"))
			}
			return tw.Flush()
		}
		if !strings.HasSuffix(plain, "\n") {
			plain += "\n"
		}
		_, err := io.WriteString(p.Out, plain)
		return err
	}
}

// PrintError renders an error cleanly (structured JSON/YAML when in structured mode, concise human text otherwise)
// and returns the semantic exit code.
func (p *Printer) PrintError(err error) int {
	if err == nil {
		return ExitOK
	}
	exitCode := ExitGeneral
	detail := ErrorDetail{
		Code:    "error",
		Message: err.Error(),
	}
	var cliErr *CLIError
	if errors.As(err, &cliErr) {
		exitCode = cliErr.ExitCode
		detail = cliErr.Detail
		if detail.Message == "" {
			detail.Message = cliErr.Error()
		}
	}
	switch p.Format {
	case FormatJSON:
		env := Envelope{
			OK:          false,
			Error:       &detail,
			NextActions: detail.NextActions,
		}
		enc := json.NewEncoder(p.Err)
		enc.SetIndent("", "  ")
		enc.SetEscapeHTML(false)
		_ = enc.Encode(env)
	case FormatYAML:
		env := Envelope{
			OK:          false,
			Error:       &detail,
			NextActions: detail.NextActions,
		}
		if raw, mErr := yaml.Marshal(env); mErr == nil {
			_, _ = p.Err.Write(raw)
		}
	default:
		_, _ = fmt.Fprintf(p.Err, "Error [%s]: %s\n", detail.Code, detail.Message)
		if detail.Hint != "" {
			_, _ = fmt.Fprintf(p.Err, "Hint: %s\n", detail.Hint)
		}
		if detail.RequestID != "" {
			_, _ = fmt.Fprintf(p.Err, "Request ID: %s\n", detail.RequestID)
		}
		for _, action := range detail.NextActions {
			_, _ = fmt.Fprintf(p.Err, "Next: %s — %s\n", action.Command, action.Description)
		}
	}
	return exitCode
}

func (p *Printer) writePrettyJSON(v any) error {
	enc := json.NewEncoder(p.Out)
	enc.SetIndent("", "  ")
	enc.SetEscapeHTML(false)
	return enc.Encode(v)
}

func (p *Printer) writeCompactJSON(v any) error {
	enc := json.NewEncoder(p.Out)
	enc.SetEscapeHTML(false)
	return enc.Encode(v)
}
