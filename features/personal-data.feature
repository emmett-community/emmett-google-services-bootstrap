Feature: Personal data
  As a service developer
  I want the personal data in my events protected by a key of the person it belongs to
  So that I can erase a person without rewriting the history of the service

  Scenario: Personal fields are stored encrypted
    Given the service protects personal data
    When an event that declares personal fields is recorded
    Then the stored event holds those fields encrypted
    And the read models show their values

  Scenario: The service reads its own data in clear
    Given an event with personal fields was recorded
    When the service reads the stream or decides a command on it
    Then it sees the values of those fields

  Scenario: Published events carry no personal data
    Given the service publishes some of its event types through an outbox
    When an event with personal fields is recorded
    Then the published event has neither those fields nor their declaration

  Scenario: A publication recovered later carries no personal data either
    Given the message broker is unavailable
    And an event with personal fields was recorded
    Then what waits to be published holds those fields encrypted
    When the recovery job publishes it
    Then the published event does not have those fields

  Scenario: A forgotten person cannot be read
    Given an event with personal data of a person was recorded
    When the service forgets that person
    Then the stream is read without those fields
    And new personal data of that person is refused

  Scenario: Personal data is never stored in clear by mistake
    Given the service does not protect personal data
    When an event that declares personal fields is recorded
    Then it fails and nothing is stored

  Scenario: The record of the service is stored with a protected event
    Given the service records something of its own with an event
    When an event with personal fields is recorded
    Then both are stored

  Scenario: Without a key to protect the keys the service does not start
    Given the service protects personal data outside the emulator
    When no Cloud KMS key is configured
    Then the service does not start
