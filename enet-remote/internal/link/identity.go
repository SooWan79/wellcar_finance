package link

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"errors"
	"fmt"
	"math/big"
	"os"
	"time"
)

// Identity는 B의 TLS 인증서입니다. 처음 실행할 때 만들어 설정 폴더에 저장합니다.
// A는 연결 키에 든 지문(Pin)과 비교해 진짜 B인지 확인합니다(인증 기관 없이 지문 고정).
type Identity struct {
	Cert tls.Certificate
	Pin  [16]byte
}

// PinOf는 인증서 공개키(SubjectPublicKeyInfo)의 SHA-256 앞 16바이트입니다.
func PinOf(c *x509.Certificate) [16]byte {
	sum := sha256.Sum256(c.RawSubjectPublicKeyInfo)
	var p [16]byte
	copy(p[:], sum[:16])
	return p
}

// LoadOrCreateIdentity는 path의 인증서를 읽고, 없으면 새로 만듭니다.
// 인증서가 바뀌면 이미 나눠 준 모든 연결 키가 무효가 되므로, 파일을 읽을 수 없을 때(백신 검사 등)는
// 새로 만들지 않고 오류를 돌려줍니다. 내용이 깨졌으면 '이름.bad'로 옮기고 새로 만들며 recreated=true입니다.
func LoadOrCreateIdentity(path string) (id *Identity, recreated bool, err error) {
	data, err := os.ReadFile(path)
	switch {
	case err == nil:
		if id, perr := parseIdentity(data); perr == nil {
			return id, false, nil
		}
		_ = os.Remove(path + ".bad")
		if err := os.Rename(path, path+".bad"); err != nil {
			return nil, false, fmt.Errorf("손상된 인증서 파일(%s)을 옮기지 못했습니다: %w", path, err)
		}
		recreated = true
	case !errors.Is(err, os.ErrNotExist):
		return nil, false, fmt.Errorf("인증서 파일(%s)을 읽지 못했습니다: %w. 백신 검사 중일 수 있으니 잠시 뒤 다시 실행하세요", path, err)
	}
	data, err = newIdentityPEM()
	if err != nil {
		return nil, false, err
	}
	if err := writeFileAtomic(path, data); err != nil {
		return nil, false, err
	}
	id, err = parseIdentity(data)
	return id, recreated, err
}

// NewIdentity는 저장하지 않는 임시 인증서를 만듭니다(시험용).
func NewIdentity() (*Identity, error) {
	data, err := newIdentityPEM()
	if err != nil {
		return nil, err
	}
	return parseIdentity(data)
}

func newIdentityPEM() ([]byte, error) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, err
	}
	serial, err := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 62))
	if err != nil {
		return nil, err
	}
	tmpl := &x509.Certificate{
		SerialNumber:          serial,
		Subject:               pkix.Name{CommonName: "ENET Remote Bridge B"},
		NotBefore:             time.Now().Add(-24 * time.Hour),
		NotAfter:              time.Now().AddDate(30, 0, 0),
		KeyUsage:              x509.KeyUsageDigitalSignature,
		ExtKeyUsage:           []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		BasicConstraintsValid: true,
		DNSNames:              []string{serverName},
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
	if err != nil {
		return nil, err
	}
	keyDER, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		return nil, err
	}
	out := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})
	out = append(out, pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: keyDER})...)
	return out, nil
}

func parseIdentity(data []byte) (*Identity, error) {
	cert, err := tls.X509KeyPair(data, data)
	if err != nil {
		return nil, err
	}
	if len(cert.Certificate) == 0 {
		return nil, errors.New("인증서가 비어 있습니다")
	}
	leaf, err := x509.ParseCertificate(cert.Certificate[0])
	if err != nil {
		return nil, err
	}
	cert.Leaf = leaf
	return &Identity{Cert: cert, Pin: PinOf(leaf)}, nil
}
