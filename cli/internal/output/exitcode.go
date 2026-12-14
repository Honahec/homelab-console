package output

// Semantic exit codes let agents branch reliably without scraping error text.
const (
	ExitOK         = 0
	ExitGeneral    = 1
	ExitUsage      = 2 // Invalid flags, missing required inputs in non-TTY, local CUE validation failure
	ExitAuth       = 3 // Missing or expired authentication
	ExitConflict   = 4 // Optimistic locking mismatch (stale revision/head, pending change)
	ExitPermission = 5 // Insufficient GitHub App or repository permissions
	ExitRemote     = 6 // Remote deployment, workflow, or GitHub operation failed
	ExitTimeout    = 7 // Wait/watch deadline exceeded
)

// NextAction gives agents concrete follow-up commands.
type NextAction struct {
	Command     string `json:"command" yaml:"command"`
	Description string `json:"description" yaml:"description"`
}

// ErrorDetail is the structured machine-readable error payload.
type ErrorDetail struct {
	Code        string       `json:"code" yaml:"code"`
	Message     string       `json:"message" yaml:"message"`
	Retryable   bool         `json:"retryable" yaml:"retryable"`
	Hint        string       `json:"hint,omitempty" yaml:"hint,omitempty"`
	RequestID   string       `json:"requestId,omitempty" yaml:"requestId,omitempty"`
	Details     any          `json:"details,omitempty" yaml:"details,omitempty"`
	NextActions []NextAction `json:"nextActions,omitempty" yaml:"nextActions,omitempty"`
}

// CLIError wraps a structured error with its semantic exit code.
type CLIError struct {
	ExitCode int
	Detail   ErrorDetail
	Cause    error
}

func (e *CLIError) Error() string {
	if e.Detail.Message != "" {
		return e.Detail.Message
	}
	if e.Cause != nil {
		return e.Cause.Error()
	}
	return e.Detail.Code
}

func (e *CLIError) Unwrap() error {
	return e.Cause
}

func UsageError(code, message, hint string, details any) *CLIError {
	return &CLIError{
		ExitCode: ExitUsage,
		Detail: ErrorDetail{
			Code:    code,
			Message: message,
			Hint:    hint,
			Details: details,
		},
	}
}

func AuthError(code, message, hint string) *CLIError {
	return &CLIError{
		ExitCode: ExitAuth,
		Detail: ErrorDetail{
			Code:      code,
			Message:   message,
			Retryable: false,
			Hint:      hint,
			NextActions: []NextAction{
				{Command: "homelab auth login", Description: "Sign in to your Homelab Console"},
			},
		},
	}
}

func TimeoutError(message string, next ...NextAction) *CLIError {
	return &CLIError{
		ExitCode: ExitTimeout,
		Detail: ErrorDetail{
			Code:        "timeout",
			Message:     message,
			Retryable:   true,
			NextActions: next,
		},
	}
}
