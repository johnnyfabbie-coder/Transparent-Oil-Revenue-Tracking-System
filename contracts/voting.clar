(define-constant ERR-NOT-AUTHORIZED (err u401))
(define-constant ERR-ALREADY-VOTED (err u405))
(define-constant ERR-VOTING-NOT-OPEN (err u501))
(define-constant ERR-VOTING-ENDED (err u502))
(define-constant ERR-INVALID-PROPOSAL-ID (err u406))
(define-constant ERR-INSUFFICIENT-BALANCE (err u503))
(define-constant ERR-DELEGATION-NOT-FOUND (err u504))
(define-constant ERR-DELEGATE-TO-SELF (err u505))
(define-constant ERR-INVALID-DELEGATE (err u506))
(define-constant ERR-QUORUM-NOT-MET (err u507))
(define-constant ERR-INVALID-VOTING-POWER (err u508))
(define-constant ERR-DELEGATION-PENDING (err u509))
(define-constant ERR-INVALID-THRESHOLD (err u510))

(define-data-var admin principal tx-sender)
(define-data-var voting-duration uint u100)
(define-data-var quorum-threshold uint u50)
(define-data-var approval-threshold uint u50)
(define-data-var delegation-fee uint u10)
(define-data-var max-delegations uint u5)

(define-map proposals
  uint
  {
    description: (string-ascii 256),
    amount: uint,
    end-block: uint,
    status: (string-ascii 32),
    total-votes: uint,
    yes-votes: uint,
    no-votes: uint,
    quorum-met: bool
  }
)

(define-map votes
  { proposal-id: uint, voter: principal }
  { voted-yes: bool, power: uint, timestamp: uint }
)

(define-map delegations
  { delegator: principal, proposal-id: uint }
  { delegate: principal, power: uint, timestamp: uint, active: bool }
)

(define-map voting-powers principal
  { direct: uint, delegated: uint, total: uint }
)

(define-map proposal-powers uint
  { total-power: uint, yes-power: uint, no-power: uint }
)

(define-data-var next-proposal-id uint u0)

(define-read-only (get-proposal (id uint))
  (map-get? proposals id)
)

(define-read-only (get-vote (proposal-id uint) (voter principal))
  (map-get? votes { proposal-id: proposal-id, voter: voter })
)

(define-read-only (get-delegation (delegator principal) (proposal-id uint))
  (map-get? delegations { delegator: delegator, proposal-id: proposal-id })
)

(define-read-only (get-voting-power (voter principal))
  (default-to { direct: u0, delegated: u0, total: u0 }
    (map-get? voting-powers voter))
)

(define-read-only (get-proposal-power (id uint))
  (default-to { total-power: u0, yes-power: u0, no-power: u0 }
    (map-get? proposal-powers id))
)

(define-read-only (is-voting-open (id uint))
  (match (get-proposal id)
    p (and (is-eq (get status p) "open")
           (<= block-height (get end-block p)))
    false)
)

(define-private (require-admin)
  (asserts! (is-eq tx-sender (var-get admin)) ERR-NOT-AUTHORIZED)
)

(define-private (require-open (id uint))
  (asserts! (is-voting-open id) 
    (if (>= block-height (get end-block (unwrap! (get-proposal id) ERR-INVALID-PROPOSAL-ID)))
        ERR-VOTING-ENDED
        ERR-VOTING-NOT-OPEN))
)

(define-private (require-valid-power (power uint))
  (let ((vp (get-voting-power tx-sender)))
    (asserts! (>= (get total vp) power) ERR-INSUFFICIENT-BALANCE))
)

(define-private (update-power (voter principal) (delta uint) (add bool))
  (let ((vp (get-voting-power voter)))
    (map-set voting-powers voter
      {
        direct: (if add (+ (get direct vp) delta) (- (get direct vp) delta)),
        delegated: (get delegated vp),
        total: (if add (+ (get total vp) delta) (- (get total vp) delta))
      }
    )
  )
)

(define-private (quorum-met (total-power uint))
  (>= (* total-power (var-get quorum-threshold))
      (* (get total-power (get-proposal-power (var-get next-proposal-id))) u100))
)

(define-public (initialize
  (duration uint) (quorum uint) (approval uint) (fee uint) (max-del uint))
  (begin
    (asserts! (is-eq (var-get voting-duration) u0) ERR-NOT-AUTHORIZED)
    (asserts! (and (>= quorum u1) (<= quorum u100)) ERR-INVALID-THRESHOLD)
    (asserts! (and (>= approval u1) (<= approval u100)) ERR-INVALID-THRESHOLD)
    (var-set admin tx-sender)
    (var-set voting-duration duration)
    (var-set quorum-threshold quorum)
    (var-set approval-threshold approval)
    (var-set delegation-fee fee)
    (var-set max-delegations max-del)
    (ok true)
  )
)

(define-public (create-proposal
  (description (string-ascii 256)) (amount uint))
  (let ((id (var-get next-proposal-id))
        (end (+ block-height (var-get voting-duration))))
    (asserts! (> (len description) u0) ERR-INVALID-PROPOSAL-ID)
    (asserts! (> amount u0) ERR-INVALID-PROPOSAL-ID)
    (map-set proposals id
      {
        description: description,
        amount: amount,
        end-block: end,
        status: "open",
        total-votes: u0,
        yes-votes: u0,
        no-votes: u0,
        quorum-met: false
      }
    )
    (map-set proposal-powers id
      { total-power: u0, yes-power: u0, no-power: u0 })
    (var-set next-proposal-id (+ id u1))
    (ok id)
  )
)

(define-public (vote (proposal-id uint) (yes bool) (power uint))
  (let ((proposal (unwrap! (get-proposal proposal-id) ERR-INVALID-PROPOSAL-ID)))
    (require-open proposal-id)
    (asserts! (is-none (get-vote proposal-id tx-sender)) ERR-ALREADY-VOTED)
    (require-valid-power power)
    (update-power tx-sender power true)
    (let ((pp (get-proposal-power proposal-id))
          (new-total (+ (get total-power pp) power))
          (new-yes (if yes (+ (get yes-power pp) power) (get yes-power pp)))
          (new-no (if yes (get no-power pp) (+ (get no-power pp) power))))
      (map-set proposal-powers proposal-id
        { total-power: new-total, yes-power: new-yes, no-power: new-no })
      (map-set proposals proposal-id
        (merge proposal
          {
            total-votes: (+ (get total-votes proposal) u1),
            yes-votes: (if yes (+ (get yes-votes proposal) u1) (get yes-votes proposal)),
            no-votes: (if yes (get no-votes proposal) (+ (get no-votes proposal) u1))
          }
        )
      )
      (map-set votes { proposal-id: proposal-id, voter: tx-sender }
        { voted-yes: yes, power: power, timestamp: block-height })
      (ok true)
    )
  )
)

(define-public (delegate (proposal-id uint) (to principal))
  (let ((vp (get-voting-power tx-sender))
        (power (get total vp)))
    (require-open proposal-id)
    (asserts! (not (is-eq tx-sender to)) ERR-DELEGATE-TO-SELF)
    (asserts! (is-none (get-delegation tx-sender proposal-id)) ERR-DELEGATION-PENDING)
    (asserts! (> power u0) ERR-INVALID-VOTING-POWER)
    (try! (stx-transfer? (var-get delegation-fee) tx-sender to))
    (map-set delegations { delegator: tx-sender, proposal-id: proposal-id }
      { delegate: to, power: power, timestamp: block-height, active: true })
    (update-power tx-sender power false)
    (let ((to-vp (get-voting-power to)))
      (map-set voting-powers to
        {
          direct: (get direct to-vp),
          delegated: (+ (get delegated to-vp) power),
          total: (+ (get total to-vp) power)
        }
      )
    )
    (ok true)
  )
)

(define-public (undelegate (proposal-id uint))
  (let ((del (unwrap! (get-delegation tx-sender proposal-id) ERR-DELEGATION-NOT-FOUND)))
    (asserts! (get active del) ERR-DELEGATION-PENDING)
    (update-power tx-sender (get power del) true)
    (let ((to-vp (get-voting-power (get delegate del))))
      (map-set voting-powers (get delegate del)
        {
          direct: (get direct to-vp),
          delegated: (- (get delegated to-vp) (get power del)),
          total: (- (get total to-vp) (get power del))
        }
      )
    )
    (map-set delegations { delegator: tx-sender, proposal-id: proposal-id }
      (merge del { active: false }))
    (ok true)
  )
)

(define-public (close (id uint))
  (let ((proposal (unwrap! (get-proposal id) ERR-INVALID-PROPOSAL-ID))
        (pp (get-proposal-power id))
        (total (get total-power pp))
        (yes (get yes-power pp)))
    (require-open id)
    (let ((quorum-ok (>= (* total (var-get quorum-threshold)) (* total u100)))
          (approved (and quorum-ok
                        (>= (* yes u100) (* total (var-get approval-threshold))))))
      (map-set proposals id
        (merge proposal
          {
            status: (if approved "approved" "rejected"),
            quorum-met: quorum-ok
          }
        )
      )
      (ok approved)
    )
  )
)

(define-public (set-power (voter principal) (power uint))
  (begin
    (require-admin)
    (map-set voting-powers voter
      { direct: power, delegated: u0, total: power })
    (ok true)
  )
)

(define-read-only (passed (id uint))
  (match (get-proposal id)
    p (and (is-eq (get status p) "approved")
           (get quorum-met p))
    false)
)