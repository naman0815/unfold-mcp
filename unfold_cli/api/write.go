package api

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
)

// TransactionState is the subset of a transaction the write layer reports back
// (before/after) so callers can show a preview and verify a change took effect.
type TransactionState struct {
	UUID                 string  `json:"uuid"`
	Amount               float64 `json:"amount"`
	Type                 string  `json:"type"`
	Narration            string  `json:"narration"`
	Notes                string  `json:"notes,omitempty"`
	IsBookmarked         bool    `json:"is_bookmarked"`
	ExcludedFromCashFlow bool    `json:"excluded_from_cash_flow"`
}

type transactionEnvelope struct {
	Data  TransactionState `json:"data"`
	Error *struct {
		Code    int    `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
}

func doTransactionRequest(method, userUUID, txnUUID string, body any) (TransactionState, error) {
	var buf io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return TransactionState{}, err
		}
		buf = bytes.NewReader(b)
	}

	req, err := APIRequest(method, Url("/v3/users/"+userUUID+"/transactions/"+txnUUID), buf)
	if err != nil {
		return TransactionState{}, err
	}
	resp, err := Client.Do(req)
	if err != nil {
		return TransactionState{}, err
	}
	defer resp.Body.Close()

	raw, _ := io.ReadAll(resp.Body)
	var env transactionEnvelope
	_ = json.Unmarshal(raw, &env)
	if resp.StatusCode/100 != 2 {
		if env.Error != nil {
			return TransactionState{}, fmt.Errorf("%s: %s (code %d)", resp.Status, env.Error.Message, env.Error.Code)
		}
		return TransactionState{}, fmt.Errorf("%s", resp.Status)
	}
	return env.Data, nil
}

// GetTransaction fetches a single transaction (read-only; used for write previews).
func GetTransaction(userUUID, txnUUID string) (TransactionState, error) {
	RefreshOrFail()
	return doTransactionRequest("GET", userUUID, txnUUID, nil)
}

// SetBookmark sets is_bookmarked on one transaction.
// Captured from the Fold iOS app: PATCH /v3/users/{user}/transactions/{txn}
// with body {"is_bookmarked": <bool>}; returns the full updated transaction.
func SetBookmark(userUUID, txnUUID string, bookmarked bool) (TransactionState, error) {
	RefreshOrFail()
	return doTransactionRequest("PATCH", userUUID, txnUUID, map[string]bool{"is_bookmarked": bookmarked})
}
