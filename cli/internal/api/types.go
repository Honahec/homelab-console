package api

import (
	"encoding/json"

	"homelab/console/cli/internal/crypto"
)

type Session struct {
	Login           *string      `json:"login"`
	Configured      bool         `json:"configured"`
	Project         *ProjectInfo `json:"project,omitempty"`
	AuthMode        string       `json:"authMode,omitempty"`
	ExpiresAt       string       `json:"expiresAt,omitempty"`
	AccessExpiresAt string       `json:"accessExpiresAt,omitempty"`
}

type ProjectInfo struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	Pending       bool   `json:"pending,omitempty"`
	DefaultBranch string `json:"defaultBranch,omitempty"`
	CanWrite      bool   `json:"canWrite,omitempty"`
}

type CLITokenResponse struct {
	Token           string `json:"token"`
	Login           string `json:"login"`
	ExpiresAt       string `json:"expiresAt"`
	AccessExpiresAt string `json:"accessExpiresAt,omitempty"`
	Refreshed       bool   `json:"refreshed,omitempty"`
}

type ConfigSnapshot struct {
	Revision string            `json:"revision"`
	Files    map[string]string `json:"files"`
}

type Change struct {
	Head      string `json:"head"`
	Number    int    `json:"number"`
	Title     string `json:"title"`
	State     string `json:"state"`
	Draft     bool   `json:"draft"`
	Merged    bool   `json:"merged"`
	UpdatedAt string `json:"updatedAt,omitempty"`
}

type ChangeFile struct {
	Filename string `json:"filename"`
	Patch    string `json:"patch"`
}

type ChangeReview struct {
	ID          int64  `json:"id"`
	Reviewer    string `json:"reviewer"`
	State       string `json:"state"`
	Body        string `json:"body"`
	Revision    string `json:"revision"`
	SubmittedAt string `json:"submittedAt"`
}

type ChangeDetail struct {
	Change
	CanApprove bool           `json:"canApprove"`
	Check      *string        `json:"check"`
	Files      []ChangeFile   `json:"files"`
	Reviews    []ChangeReview `json:"reviews"`
}

type QueuedChange struct {
	Number int    `json:"number"`
	Head   string `json:"head"`
}

type DeploymentSource struct {
	Title         string  `json:"title"`
	Manual        bool    `json:"manual"`
	Host          *string `json:"host,omitempty"`
	Batch         bool    `json:"batch,omitempty"`
	Pull          *int    `json:"pull,omitempty"`
	ConsoleChange bool    `json:"consoleChange,omitempty"`
}

type DeploymentRun struct {
	ID         int64            `json:"id"`
	Revision   string           `json:"revision"`
	Status     string           `json:"status"`
	Conclusion *string          `json:"conclusion"`
	Outcome    string           `json:"outcome,omitempty"`
	CreatedAt  string           `json:"createdAt"`
	Attempt    int              `json:"attempt"`
	Source     DeploymentSource `json:"source"`
}

type DeploymentList struct {
	HasNextPage bool            `json:"hasNextPage"`
	Runs        []DeploymentRun `json:"runs"`
}

type DeployResult struct {
	Host             string   `json:"host"`
	Revision         string   `json:"revision"`
	State            string   `json:"state"`
	ObservedAt       string   `json:"observedAt"`
	EnvironmentFiles []string `json:"environmentFiles"`
	PreviousRevision string   `json:"previousRevision,omitempty"`
	Managed          *bool    `json:"managed,omitempty"`
}

type DeploymentJob struct {
	FailedStep string  `json:"failedStep,omitempty"`
	ID         int64   `json:"id"`
	Name       string  `json:"name"`
	Status     string  `json:"status"`
	Conclusion *string `json:"conclusion"`
	URL        string  `json:"url"`
}

type DeploymentPreview struct {
	Job       int64  `json:"job,omitempty"`
	Log       string `json:"log,omitempty"`
	Truncated bool   `json:"truncated,omitempty"`
	StepOnly  bool   `json:"stepOnly,omitempty"`
	Reason    string `json:"reason,omitempty"`
	Evidence  string `json:"evidence,omitempty"`
}

type DeploymentDetail struct {
	Outcome     string             `json:"outcome,omitempty"`
	Attempt     int                `json:"attempt"`
	Conclusion  *string            `json:"conclusion"`
	CanCancel   bool               `json:"canCancel"`
	Status      string             `json:"status"`
	Revision    string             `json:"revision"`
	Source      DeploymentSource   `json:"source"`
	BatchPhase  string             `json:"batchPhase,omitempty"`
	Results     []DeployResult     `json:"results"`
	ReportError map[string]any     `json:"reportError,omitempty"`
	Preview     *DeploymentPreview `json:"preview,omitempty"`
	Jobs        []DeploymentJob    `json:"jobs"`
}

type JobLogOutput struct {
	Log       string `json:"log"`
	Truncated bool   `json:"truncated,omitempty"`
	StepOnly  bool   `json:"stepOnly,omitempty"`
	Reason    string `json:"reason,omitempty"`
	Evidence  string `json:"evidence,omitempty"`
}

type HostRun struct {
	ID         int64   `json:"id"`
	Title      string  `json:"title"`
	URL        string  `json:"url"`
	Status     string  `json:"status"`
	Conclusion *string `json:"conclusion"`
	UpdatedAt  string  `json:"updatedAt"`
}

type HostProgressStep struct {
	Number     int     `json:"number"`
	Name       string  `json:"name"`
	Status     string  `json:"status"`
	Conclusion *string `json:"conclusion"`
}

type HostProgressJob struct {
	ID         int64              `json:"id"`
	Name       string             `json:"name"`
	Status     string             `json:"status"`
	Conclusion *string            `json:"conclusion"`
	Steps      []HostProgressStep `json:"steps"`
}

type HostProgress struct {
	ID         int64             `json:"id"`
	URL        string            `json:"url"`
	AgeMissing bool              `json:"ageMissing"`
	Jobs       []HostProgressJob `json:"jobs"`
}

type HostStatus struct {
	Recipient  string        `json:"recipient,omitempty"`
	Ready      bool          `json:"ready"`
	Redeployed *bool         `json:"redeployed,omitempty"`
	Runs       []HostRun     `json:"runs"`
	Progress   *HostProgress `json:"progress"`
}

type EncryptionKey struct {
	KeyID     string `json:"keyId"`
	PublicKey string `json:"publicKey"`
}

type BootstrapRequest struct {
	Revision     string              `json:"revision"`
	Endpoint     string              `json:"endpoint"`
	Port         int                 `json:"port"`
	User         string              `json:"user"`
	Fingerprint  string              `json:"fingerprint"`
	BootstrapKey crypto.SealedSecret `json:"bootstrapKey"`
	DeployKey    crypto.SealedSecret `json:"deployKey"`
}

type AdoptRequest struct {
	Revision    string              `json:"revision"`
	DeployKey   crypto.SealedSecret `json:"deployKey"`
	Fingerprint string              `json:"fingerprint"`
}

type EnvironmentReadDispatch struct {
	Direct     bool
	Ciphertext string `json:"ciphertext,omitempty"`
	ID         int64  `json:"id,omitempty"`
	URL        string `json:"url,omitempty"`
}

type ImageResolveResult struct {
	Source *string `json:"source,omitempty"`
	ID     int64   `json:"id,omitempty"`
}

type StarterUpdateStatus struct {
	State string  `json:"state"`
	Pull  *string `json:"pull"`
}

type ConsoleUpdateStatus struct {
	Current         string           `json:"current"`
	Latest          string           `json:"latest"`
	Breaking        bool             `json:"breaking"`
	DeploymentFiles bool             `json:"deploymentFiles"`
	CanUpdate       bool             `json:"canUpdate,omitempty"`
	Releases        []map[string]any `json:"releases,omitempty"`
	Deployment      map[string]any   `json:"deployment,omitempty"`
}

type OperationEntry struct {
	RequestID   string            `json:"requestId"`
	Time        string            `json:"time"`
	Method      string            `json:"method"`
	Route       string            `json:"route"`
	Project     string            `json:"project"`
	Actor       string            `json:"actor,omitempty"`
	Target      string            `json:"target,omitempty"`
	Status      int               `json:"status"`
	DurationMs  int               `json:"durationMs"`
	Code        string            `json:"code,omitempty"`
	Diagnosis   string            `json:"diagnosis,omitempty"`
	Permissions string            `json:"permissions,omitempty"`
	Values      map[string]string `json:"values,omitempty"`
	Run         *int64            `json:"run,omitempty"`
	Pull        *int              `json:"pull,omitempty"`
}

type OperationList struct {
	Entries    []OperationEntry `json:"entries"`
	NextCursor *string          `json:"nextCursor"`
}

type OperationTrace struct {
	RequestID string           `json:"requestId"`
	Partial   bool             `json:"partial,omitempty"`
	Spans     []map[string]any `json:"spans"`
}

type RawJSON = json.RawMessage
