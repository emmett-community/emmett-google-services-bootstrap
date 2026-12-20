Feature: Idempotent requests
  As a service developer
  I want a request repeated by a client to be applied once
  So that a lost response never makes my service do the same thing twice

  Scenario: A repeated request is applied once
    Given the service accepts idempotency keys
    When a client sends the same request twice with the same key
    Then it is applied once
    And both times the client gets the same response

  Scenario: An operation already applied changes nothing, whatever the key
    Given the service accepts idempotency keys
    And a request with an operation id was applied
    When a client sends the same operation id with another key
    Then it is not applied again

  Scenario: A key used for another request is refused
    Given the service accepts idempotency keys
    And a request with a key was applied
    When the same key arrives with another request
    Then the client is told the key was already used

  Scenario: A service that does not accept keys never runs a keyed request unprotected
    Given the service does not accept idempotency keys
    When a request with a key arrives at a protected operation
    Then the request fails
    And a request without a key is handled as usual
