(define-constant ERR-NOT-AUTHORIZED u401)
(define-constant ERR-PROPOSAL-NOT-FOUND u402)
(define-constant ERR-NOT-APPROVED u403)
(define-constant ERR-INSUFFICIENT-BALANCE u404)
(define-constant ERR-ALREADY-DISBURSED u405)
(define-constant ERR-INVALID-RECIPIENT u406)
(define-constant ERR-TIMED-OUT u407)
(define-constant ERR-INVALID-AMOUNT u408)
(define-constant ERR-VOTING-CONTRACT-FAIL u409)
(define-constant ERR-PROPOSAL-CONTRACT-FAIL u410)

(define-constant DISBURSEMENT-FEE u500)
(define-constant TIMEOUT-BLOCKS u1440)
(define-constant MIN-APPROVAL-PCT u51)

(define-data-var treasury-nonce uint u0)
(define-data-var admin principal tx-sender)
(define-data-var fee-recipient principal tx-sender)

(define-map disbursements
  uint
  {
    proposal-id: uint,
    recipient: principal,
    amount: uint,
    status: (string-ascii 20),
    timestamp: uint,
    disbursed-at: (optional uint),
    voter-count: uint,
    yes-votes: uint
  }
)

(define-map proposal-cache
  uint
  {
    description: (string-utf8 256),
    amount: uint,
    proposer: principal,
    active: bool
  }
)

(define-map voting-cache
  uint
  {
    yes: uint,
    no: uint,
    end-block: uint
  }
)

(define-read-only (get-disbursement (nonce uint))
  (map-get? disbursements nonce)
)

(define-read-only (get-proposal (id uint))
  (map-get? proposal-cache id)
)

(define-read-only (get-voting (id uint))
  (map-get? voting-cache id)
)

(define-read-only (is-admin)
  (is-eq tx-sender (var-get admin))
)

(define-read-only (calculate-fee (amount uint))
  (ok (/ (* amount DISBURSEMENT-FEE) u100000))
)

(define-private (validate-recipient (recipient principal))
  (and (not (is-eq recipient tx-sender)) (not (is-eq recipient (as-contract tx-sender))))
)

(define-public (initialize-admin (new-admin principal))
  (begin
    (asserts! (is-admin) (err ERR-NOT-AUTHORIZED))
    (var-set admin new-admin)
    (ok true)
  )
)

(define-public (set-fee-recipient (recipient principal))
  (begin
    (asserts! (is-admin) (err ERR-NOT-AUTHORIZED))
    (asserts! (validate-recipient recipient) (err ERR-INVALID-RECIPIENT))
    (var-set fee-recipient recipient)
    (ok true)
  )
)

(define-public (cache-proposal
    (proposal-id uint)
    (description (string-utf8 256))
    (amount uint)
    (proposer principal))
  (begin
    (asserts! (is-admin) (err ERR-NOT-AUTHORIZED))
    (map-set proposal-cache proposal-id
      { description: description, amount: amount, proposer: proposer, active: true })
    (ok true)
  )
)

(define-public (cache-voting
    (proposal-id uint)
    (yes uint)
    (no uint)
    (end-block uint))
  (begin
    (asserts! (is-admin) (err ERR-NOT-AUTHORIZED))
    (map-set voting-cache proposal-id { yes: yes, no: no, end-block: end-block })
    (ok true)
  )
)

(define-public (request-disbursement
    (proposal-id uint)
    (recipient principal))
  (let (
    (nonce (var-get treasury-nonce))
    (proposal (unwrap! (get-proposal proposal-id) (err ERR-PROPOSAL-NOT-FOUND)))
    (voting (unwrap! (get-voting proposal-id) (err ERR-VOTING-CONTRACT-FAIL)))
    (total-votes (+ (get yes voting) (get no voting)))
    (approval-pct (if (> total-votes u0) (/ (* (get yes voting) u100) total-votes) u0))
    (current-block block-height)
  )
    (asserts! (get active proposal) (err ERR-PROPOSAL-NOT-FOUND))
    (asserts! (validate-recipient recipient) (err ERR-INVALID-RECIPIENT))
    (asserts! (>= approval-pct MIN-APPROVAL-PCT) (err ERR-NOT-APPROVED))
    (asserts! (<= current-block (get end-block voting)) (err ERR-TIMED-OUT))
    (asserts! (>= (stx-get-balance (as-contract tx-sender)) (get amount proposal)) (err ERR-INSUFFICIENT-BALANCE))
    (map-set disbursements nonce
      {
        proposal-id: proposal-id,
        recipient: recipient,
        amount: (get amount proposal),
        status: "pending",
        timestamp: current-block,
        disbursed-at: none,
        voter-count: total-votes,
        yes-votes: (get yes voting)
      }
    )
    (var-set treasury-nonce (+ nonce u1))
    (print { event: "disbursement-requested", nonce: nonce, proposal-id: proposal-id })
    (ok nonce)
  )
)

(define-public (execute-disbursement (nonce uint))
  (let (
    (disbursement (unwrap! (get-disbursement nonce) (err ERR-PROPOSAL-NOT-FOUND)))
    (amount (get amount disbursement))
    (fee (unwrap! (calculate-fee amount) (err ERR-INVALID-AMOUNT)))
    (net-amount (- amount fee))
    (recipient (get recipient disbursement))
    (fee-to (var-get fee-recipient))
  )
    (asserts! (is-eq (get status disbursement) "pending") (err ERR-ALREADY-DISBURSED))
    (asserts! (> net-amount u0) (err ERR-INSUFFICIENT-BALANCE))
    (try! (as-contract (stx-transfer? fee tx-sender fee-to)))
    (try! (as-contract (stx-transfer? net-amount tx-sender recipient)))
    (map-set disbursements nonce
      (merge disbursement
        {
          status: "executed",
          disbursed-at: (some block-height)
        }
      )
    )
    (print { event: "disbursement-executed", nonce: nonce, amount: amount, net: net-amount })
    (ok true)
  )
)

(define-public (cancel-disbursement (nonce uint))
  (let (
    (disbursement (unwrap! (get-disbursement nonce) (err ERR-PROPOSAL-NOT-FOUND)))
  )
    (asserts! (or (is-admin) (is-eq tx-sender (get recipient disbursement))) (err ERR-NOT-AUTHORIZED))
    (asserts! (is-eq (get status disbursement) "pending") (err ERR-ALREADY-DISBURSED))
    (map-set disbursements nonce
      (merge disbursement { status: "cancelled" })
    )
    (ok true)
  )
)

(define-read-only (get-treasury-nonce)
  (ok (var-get treasury-nonce))
)

(define-read-only (get-admin)
  (ok (var-get admin))
)

(define-read-only (get-fee-recipient)
  (ok (var-get fee-recipient))
)