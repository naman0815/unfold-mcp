package api

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	"github.com/spf13/viper"
)

const (
	testUser = "11111111-1111-1111-1111-111111111111"
	testTxn  = "22222222-2222-2222-2222-222222222222"
)

type recorded struct {
	Method, Path, Body, Auth string
}

// fakeFold mimics the three endpoints the bookmark flow touches, using the
// shapes captured from the real app, and records every request it receives.
func fakeFold(t *testing.T) (*httptest.Server, *[]recorded) {
	var mu sync.Mutex
	var log []recorded
	bookmarked := false
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		mu.Lock()
		log = append(log, recorded{r.Method, r.URL.Path, string(b), r.Header.Get("Authorization")})
		mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.URL.Path == "/v1/auth/tokens/refresh":
			io.WriteString(w, `{"data":{"access_token":"new-access","refresh_token":"new-refresh"}}`)
		case r.URL.Path == "/v3/users/"+testUser+"/transactions/"+testTxn:
			if r.Method == "PATCH" {
				var body map[string]bool
				json.Unmarshal(b, &body)
				bookmarked = body["is_bookmarked"]
			}
			json.NewEncoder(w).Encode(map[string]any{"data": map[string]any{
				"uuid": testTxn, "amount": 1178.82, "type": "OUTGOING",
				"narration": "CARD/AIRTEL", "is_bookmarked": bookmarked,
			}, "error": nil})
		default:
			w.WriteHeader(404)
		}
	}))
	t.Cleanup(srv.Close)
	return srv, &log
}

func setup(t *testing.T) *[]recorded {
	srv, log := fakeFold(t)
	t.Setenv("UNFOLD_API_BASE", srv.URL)
	viper.Reset()
	viper.Set("token.access", "old-access")
	viper.Set("token.refresh", "old-refresh")
	return log
}

func TestSetBookmarkSendsCapturedRequestShape(t *testing.T) {
	log := setup(t)

	st, err := SetBookmark(testUser, testTxn, true)
	if err != nil {
		t.Fatal(err)
	}
	if !st.IsBookmarked {
		t.Fatalf("expected bookmarked in response, got %+v", st)
	}

	var patch *recorded
	for i := range *log {
		if (*log)[i].Method == "PATCH" {
			patch = &(*log)[i]
		}
	}
	if patch == nil {
		t.Fatal("no PATCH was sent")
	}
	if patch.Path != "/v3/users/"+testUser+"/transactions/"+testTxn {
		t.Errorf("wrong path %q", patch.Path)
	}
	if patch.Body != `{"is_bookmarked":true}` {
		t.Errorf("wrong body %q (must match the captured app request)", patch.Body)
	}
	if patch.Auth != "Bearer new-access" {
		t.Errorf("PATCH should use the refreshed token, got %q", patch.Auth)
	}
}

func TestGetTransactionNeverWrites(t *testing.T) {
	log := setup(t)
	if _, err := GetTransaction(testUser, testTxn); err != nil {
		t.Fatal(err)
	}
	for _, r := range *log {
		if r.Method == "PATCH" || r.Method == "POST" && r.Path != "/v1/auth/tokens/refresh" {
			t.Errorf("read path performed a write: %s %s", r.Method, r.Path)
		}
	}
}

func TestSetBookmarkSurfacesAPIError(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v1/auth/tokens/refresh" {
			io.WriteString(w, `{"data":{"access_token":"a","refresh_token":"r"}}`)
			return
		}
		w.WriteHeader(422)
		io.WriteString(w, `{"data":null,"error":{"code":3034,"message":"cannot do that"}}`)
	}))
	defer srv.Close()
	t.Setenv("UNFOLD_API_BASE", srv.URL)
	viper.Reset()
	if _, err := SetBookmark(testUser, testTxn, true); err == nil || !contains(err.Error(), "cannot do that") {
		t.Fatalf("expected API error message to surface, got %v", err)
	}
}

func contains(s, sub string) bool { return len(s) >= len(sub) && (func() bool { return indexOf(s, sub) >= 0 })() }
func indexOf(s, sub string) int {
	for i := 0; i+len(sub) <= len(s); i++ {
		if s[i:i+len(sub)] == sub {
			return i
		}
	}
	return -1
}
