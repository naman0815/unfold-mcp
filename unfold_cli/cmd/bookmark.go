package cmd

import (
	"encoding/json"
	"fmt"
	"os"

	"github.com/spf13/cobra"
	"github.com/spf13/viper"

	"github.com/wantguns/unfold/api"
)

var BookmarkCmd = &cobra.Command{
	Use:   "bookmark <transaction-uuid>",
	Short: "Bookmark (or un-bookmark) a transaction. WRITES to your Fold account unless --dry-run is set.",
	Args:  cobra.ExactArgs(1),
	Run:   bookmarkCmdHandler,
}

func init() {
	BookmarkCmd.Flags().Bool("off", false, "Remove the bookmark instead of adding it")
	BookmarkCmd.Flags().Bool("dry-run", false, "Fetch the current state and print the intended change without writing anything")
}

// bookmarkResult is the machine-readable payload fold-mcp parses from stdout.
type bookmarkResult struct {
	DryRun bool                  `json:"dry_run"`
	Target bool                  `json:"target_is_bookmarked"`
	Before api.TransactionState  `json:"before"`
	After  *api.TransactionState `json:"after,omitempty"`
}

func fail(msg string, err error) {
	fmt.Fprintf(os.Stderr, "%s: %v\n", msg, err)
	os.Exit(1)
}

func bookmarkCmdHandler(cmd *cobra.Command, args []string) {
	off, _ := cmd.Flags().GetBool("off")
	dryRun, _ := cmd.Flags().GetBool("dry-run")
	target := !off

	user := viper.GetString("fold_user.uuid")
	if user == "" {
		fail("bookmark", fmt.Errorf("no fold_user.uuid in config; run `unfold login` first"))
	}

	before, err := api.GetTransaction(user, args[0])
	if err != nil {
		fail("could not fetch transaction", err)
	}

	res := bookmarkResult{DryRun: dryRun, Target: target, Before: before}
	if !dryRun && before.IsBookmarked != target {
		after, err := api.SetBookmark(user, args[0], target)
		if err != nil {
			fail("bookmark update failed", err)
		}
		res.After = &after
	} else if !dryRun {
		res.After = &before // already in the requested state; no write needed
	}

	out, _ := json.Marshal(res)
	fmt.Println(string(out))
}
