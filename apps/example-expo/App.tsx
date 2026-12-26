import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import {
  FourDProvider,
  createFourD,
  createSecureCookieStore,
  expoTransport,
  expoSecureBackend,
  useFourDSession,
  useFourDQuery,
  type FourDClient,
} from "@4d/mobile";

/**
 * Replace with your own deployment URL. HTTPS is required outside localhost.
 * Never place credentials here: the login form sends them at runtime.
 */
const FOURD_BASE_URL = "https://example.4d.com";

export default function App() {
  const [client, setClient] = useState<FourDClient | null>(null);
  const [startupError, setStartupError] = useState<string | null>(null);
  const clientRef = useRef<FourDClient | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // The secure store is used only for opaque cookie storage here. The
        // SDK never persists the password unless the app explicitly asks its
        // own credential store to.
        const cookieStore = createSecureCookieStore(await expoSecureBackend());
        const created = createFourD({
          baseUrl: FOURD_BASE_URL,
          restPath: "/rest",
          applicationId: "fourd-example",
          serverId: "reference",
          auth: { kind: "directory" },
          transport: expoTransport(),
          cookieStore,
        });
        clientRef.current = created;
        await created.initialize();
        if (!cancelled) setClient(created);
      } catch (error) {
        if (!cancelled) {
          setStartupError(error instanceof Error ? error.message : String(error));
        }
      }
    })();
    return () => {
      cancelled = true;
      void clientRef.current?.dispose();
    };
  }, []);

  if (startupError) {
    return (
      <View style={styles.screen}>
        <Text style={styles.title}>4D SDK could not start</Text>
        <Text style={styles.error}>{startupError}</Text>
        <Text style={styles.hint}>
          Install the optional Expo modules and use a development build; see the
          example README.
        </Text>
      </View>
    );
  }
  if (!client) {
    return (
      <View style={styles.screen}>
        <Text style={styles.title}>Preparing 4D session…</Text>
      </View>
    );
  }
  return (
    <FourDProvider client={client}>
      <Gate />
    </FourDProvider>
  );
}

function Gate() {
  const { state, login, logout } = useFourDSession();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  if (state.status === "authenticated" || state.status === "guest") {
    return <Employees onSignOut={() => void logout()} />;
  }

  return (
    <View style={styles.screen}>
      <Text style={styles.title}>Sign in to 4D</Text>
      <TextInput
        style={styles.input}
        placeholder="Username"
        autoCapitalize="none"
        value={username}
        onChangeText={setUsername}
      />
      <TextInput
        style={styles.input}
        placeholder="Password"
        secureTextEntry
        value={password}
        onChangeText={setPassword}
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Pressable
        style={styles.button}
        onPress={() => {
          setError(null);
          void login({ username, password }).catch((caught: unknown) =>
            setError(caught instanceof Error ? caught.message : String(caught)),
          );
        }}
      >
        <Text style={styles.buttonText}>Sign in</Text>
      </Pressable>
      <Text style={styles.hint}>Session: {state.status}</Text>
    </View>
  );
}

function Employees({ onSignOut }: { onSignOut: () => void }) {
  const { data, loading, error, refetch, source } = useFourDQuery<{ name: string }>(
    "Employees",
    { top: 20, orderBy: "name", cachePolicy: "network-only" },
  );

  return (
    <View style={styles.screen}>
      <Text style={styles.title}>Employees</Text>
      {loading && !data ? <Text>Loading…</Text> : null}
      {error ? <Text style={styles.error}>{error.message}</Text> : null}
      {(data?.entities ?? []).map((employee) => (
        <Text key={employee.__KEY} style={styles.row}>
          {employee.name ?? "(unnamed)"} — {employee.__KEY}
        </Text>
      ))}
      <Text style={styles.hint}>Source: {source ?? "—"}</Text>
      <Pressable style={styles.button} onPress={() => void refetch()}>
        <Text style={styles.buttonText}>Refresh</Text>
      </Pressable>
      <Pressable style={styles.button} onPress={onSignOut}>
        <Text style={styles.buttonText}>Sign out</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, justifyContent: "center", padding: 24, gap: 10 },
  title: { fontSize: 22, fontWeight: "600", marginBottom: 8 },
  input: { borderWidth: 1, borderColor: "#999", borderRadius: 6, padding: 10 },
  button: { backgroundColor: "#1f6feb", padding: 12, borderRadius: 6, alignItems: "center" },
  buttonText: { color: "white", fontWeight: "600" },
  error: { color: "#b00020" },
  hint: { color: "#555" },
  row: { paddingVertical: 4 },
});
