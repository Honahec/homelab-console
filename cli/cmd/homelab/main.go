package main

import (
	"os"

	"homelab/console/cli/internal/cli"
)

func main() {
	app := cli.NewApp(os.Stdin, os.Stdout, os.Stderr)
	os.Exit(app.Execute(os.Args[1:]))
}
